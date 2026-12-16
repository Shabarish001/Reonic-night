"""Adapter for the frontend contract (src/contract/api.ts): /api/surveys/... and /api/template.

A frontend "survey" is one of our homes. This module only translates shapes. The pipeline, repository and
storage are the existing ones. Installer actions (field edits, flag resolutions, submission) live in
`homes.metadata`, so the AI output stored in `surveys.result` is never overwritten.
"""
import asyncio
import logging
import re
from datetime import datetime, timezone
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from pydantic import BaseModel

from app.api.routes import _start_run, get_app_settings, get_repo, get_storage, require_api_key
from app.config import Settings
from app.errors import AppError, InvalidInputError, NotFoundError
from app.evaluation.metrics import evaluate, load_ground_truth
from app.models.contracts import FieldReview, SurveyResult
from app.pipeline.ingestion import ValidatedAsset, validate_notes, validate_upload
from app.providers.base import ProviderError
from app.services.repository import Repository
from app.services.storage import Storage, build_path
from app.services.survey_schema import schema_for

log = logging.getLogger(__name__)

frontend = APIRouter(prefix="/api", tags=["frontend"], dependencies=[Depends(require_api_key)])

URL_TTL = 3600
# Frontend section keys. Backend categories that differ are mapped here (both directions).
CATEGORY_TO_SECTION = {"installation_space": "spaces"}
SECTION_TO_CATEGORY = {v: k for k, v in CATEGORY_TO_SECTION.items()}
# Coarse bands only. The backend does not produce calibrated probabilities (SPEC section 5).
SCORE = {"high": 0.9, "medium": 0.6, "low": 0.3}

DEFAULT_SECTIONS = [
    {"key": "roof", "label": "Roof", "photoHint": "Whole roof face, from the street or garden"},
    {"key": "electrical", "label": "Electrical", "photoLabel": "Meter cabinet", "photoHint": "Open meter cabinet with the main fuse visible"},
    {"key": "heating", "label": "Heating", "photoHint": "Boiler or heat source with its type plate"},
    {"key": "spaces", "label": "Spaces", "photoLabel": "Space", "photoHint": "Where a battery or heat pump could go"},
    {"key": "household", "label": "Household", "photoLabel": "Other", "photoHint": "Anything else: bills, EV, garage"},
]


# ---------------------------------------------------------------- request bodies
class CreateSurvey(BaseModel):
    address: str
    customerName: str = ""
    templateId: str | None = None


class UpdateField(BaseModel):
    value: str | float | int | bool | None = None
    status: str


class UpdatePhoto(BaseModel):
    section: str | None = None


class ResolveFlag(BaseModel):
    resolution: str
    photoId: str | None = None
    note: str | None = None


# ---------------------------------------------------------------- helpers
def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _iso(value: str | None) -> str | None:
    """UTC with a trailing Z: the frontend schema (zod datetime) rejects +00:00 offsets."""
    if not value:
        return None
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _section_of(category: str) -> str:
    return CATEGORY_TO_SECTION.get(category, category)


def _label(key: str) -> str:
    return key.replace("_", " ").strip().title()


def _prim(v: Any) -> str | float | int | bool | None:
    if v is None or isinstance(v, (str, int, float, bool)):
        return v
    if isinstance(v, (list, tuple)):
        return ", ".join(str(x) for x in v)
    return str(v)


def _meta(home: dict) -> dict:
    return dict(home.get("metadata") or {})


async def _home(repo: Repository, survey_id: UUID) -> dict:
    home = await repo.get_home(survey_id)
    if home is None:
        raise NotFoundError("Survey not found")
    return home


def _squash(s: str) -> str:
    return " ".join(s.split()).casefold()


def _is_memo_asset(a: dict) -> bool:
    if a["kind"] == "audio":
        return True
    return a["kind"] == "text" and (a.get("metadata") or {}).get("origin", "memo") == "memo"


async def _store(repo: Repository, storage: Storage, home_id: UUID, v: ValidatedAsset, meta: dict) -> dict:
    asset_id = uuid4()
    path = build_path(home_id, asset_id, v.filename)
    await storage.upload(path, v.data, v.mime_type)
    try:
        return await repo.create_asset(
            {
                "id": str(asset_id), "home_id": str(home_id), "kind": v.kind.value, "storage_path": path,
                "mime_type": v.mime_type, "metadata": {"size_bytes": len(v.data), "original_filename": v.filename, **meta},
            }
        )
    except Exception:
        try:
            await storage.delete(path)
        except Exception:
            log.warning("cleanup after failed asset insert did not complete")
        raise


async def _drop_asset(repo: Repository, storage: Storage, a: dict) -> None:
    await repo.delete_asset(UUID(a["id"]))
    try:
        await storage.delete(a["storage_path"])
    except Exception:
        log.warning("storage delete failed asset=%s", a["id"])


async def _photo(storage: Storage, a: dict) -> dict:
    return {
        "id": a["id"],
        "url": await storage.signed_url(a["storage_path"], URL_TTL),
        "section": (a.get("metadata") or {}).get("section"),
        "createdAt": _iso(a["created_at"]),
    }


async def _memo(storage: Storage, assets: list[dict]) -> dict | None:
    memo_assets = [a for a in assets if _is_memo_asset(a)]
    if not memo_assets:
        return None
    audio = next((a for a in memo_assets if a["kind"] == "audio"), None)
    text = next((a for a in memo_assets if a["kind"] == "text"), None)
    notes = None
    if text is not None:
        try:
            notes = (await storage.download(text["storage_path"])).decode("utf-8", errors="replace")
        except Exception:
            notes = None
    meta = (audio or {}).get("metadata") or {}
    return {
        "id": (audio or text)["id"],
        "audioUrl": await storage.signed_url(audio["storage_path"], URL_TTL) if audio else None,
        "durationSec": meta.get("duration_sec"),
        "notes": notes,
        "transcript": meta.get("live_transcript") or notes,
    }


def _field_type(spec: Any, value: Any, unit: str | None) -> str:
    if spec is not None:
        return {"string": "text", "number": "number", "integer": "number", "enum": "enum", "boolean": "boolean", "list": "text"}[spec.type]
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)) or unit:
        return "number"
    return "text"


def build_template(survey: dict | None, schema: Any) -> dict:
    """Template for the UI. Fields come from the survey itself, so any schema or dynamic field set renders."""
    sections = [dict(s) for s in DEFAULT_SECTIONS]
    fields: list[dict] = []
    if survey:
        specs = {f.key: f for f in schema.fields}
        known = {s["key"] for s in sections}
        for f in survey["fields"]:
            key, cat = f["field"], f["category"]
            sec = _section_of(cat)
            if sec not in known:
                known.add(sec)
                sections.append({"key": sec, "label": _label(cat)})
            spec = specs.get(key)
            d: dict[str, Any] = {
                "key": key, "section": sec, "label": f["label"], "type": _field_type(spec, f.get("value"), f.get("unit")),
                "required": bool(spec.required) if spec else False,
            }
            if f.get("unit"):
                d["unit"] = f["unit"]
            if spec is not None and spec.type == "enum":
                d["options"] = [str(x) for x in spec.allowed_values or []]
            hint = (spec.description if spec and spec.description else None) or (f.get("follow_up") if f["status"] == "missing" else None)
            if hint:
                d["hint"] = hint
            fields.append(d)
    return {
        "id": survey["schema_version"] if survey else schema.version,
        "name": "Site survey (provisional)" if (survey and survey.get("provisional")) or not schema.fields else "Site survey",
        "sections": sections,
        "fields": fields,
    }


def _plain(v: Any) -> Any:
    """63.0 -> 63, so the UI shows the same number the memo or label states."""
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return _prim(v)


def _evidence(f: dict, obs: dict[str, dict]) -> list[dict]:
    """Evidence for the UI. For a conflict, one representative item per competing value carries `value`
    (what that source alone says) so the installer can pick one. Every other item omits the key."""
    refs: list[dict] = []
    seen: set[str] = set()
    rep_value: dict[str, Any] = {}
    if f["status"] == "conflicting":
        for c in f.get("candidates", []):
            ev = c.get("evidence") or []
            if ev:
                digits = re.sub(r"\D", "", str(_plain(c.get("value"))))
                # Show the evidence item that actually states the value (e.g. the "63 A" line, not the "MAIN FUSE" heading).
                rep = next((e for e in ev if digits and digits in re.sub(r"\D", "", f"{e.get('excerpt') or ''}")), ev[0])
                rep_value[rep["observation_id"]] = _plain(c.get("value"))
                refs.append(rep)
                seen.add(rep["observation_id"])
    refs += [e for e in f.get("evidence", []) if e["observation_id"] not in seen]

    out: list[dict] = []
    for e in refs:
        o = obs.get(e["observation_id"], {})
        if e["type"] == "image":
            item: dict[str, Any] = {"kind": "photo", "photoId": e["asset_id"], "caption": e.get("excerpt") or e.get("observation")}
        else:
            item = {"kind": "memo", "quote": e.get("excerpt") or e.get("observation") or ""}
            if o.get("timestamp_start_s") is not None:
                item["startSec"] = o["timestamp_start_s"]
        if e["observation_id"] in rep_value:
            item["value"] = rep_value[e["observation_id"]]
        out.append(item)
    return out


def _fields(survey: dict | None, edits: dict, obs: dict[str, dict]) -> list[dict]:
    out = []
    for f in (survey or {}).get("fields", []):
        edit = edits.get(f["field"])
        conf = f["confidence"] if f["confidence"] in SCORE else "low"
        out.append(
            {
                "key": f["field"],
                "value": _prim(edit["value"] if edit else f.get("value")),
                "confidence": conf,
                "score": SCORE[conf],
                "evidence": _evidence(f, obs),
                "status": edit["status"] if edit else "ai",
            }
        )
    return out


def _action(follow_up: str | None) -> str:
    low = (follow_up or "").lower()
    return "add_photo" if "photo" in low else "add_note"


def _flags(survey: dict | None, edits: dict, resolutions: dict) -> list[dict]:
    flags: list[dict] = []
    if not survey:
        return flags

    def resolved_state(fid: str, key: str | None) -> tuple[bool, str | None, str | None]:
        if key and key in edits:
            st = edits[key]["status"]
            return True, ("not_available" if st == "not_available" else "confirmed"), edits[key].get("note")
        r = resolutions.get(fid)
        if r:
            return True, r["resolution"], r.get("note")
        return False, None, None

    for f in survey["fields"]:
        st, conf = f["status"], f["confidence"]
        if st == "missing":
            kind, msg, action = "missing", f"{f['label']} not found", _action(f.get("follow_up"))
        elif st == "conflicting":
            kind, msg, action = "conflict", f"{f['label']}: sources disagree", "confirm"
        elif st == "uncertain" or (conf == "low" and f.get("value") is not None):
            kind, msg, action = "low_confidence", f"{f['label']}: please confirm", "confirm"
        else:
            continue
        fid = f"flag-{f['field']}"
        res, how, note = resolved_state(fid, f["field"])
        flags.append(
            {
                "id": fid, "kind": kind, "section": _section_of(f["category"]), "fieldKey": f["field"], "message": msg,
                "reason": (f.get("conflict_reason") if kind == "conflict" else None)
                or f.get("follow_up")
                or "The copilot could not establish this from the photos or memo.",
                "action": action, "resolved": res, "resolution": how, "resolutionNote": note,
            }
        )
    for fl in survey.get("flags", []):
        if fl["severity"] == "info" or fl.get("field_key") or fl["code"] in ("provisional_schema", "reconciliation_failed"):
            continue
        fid = f"flag-global-{fl['code']}"
        if any(x["id"] == fid for x in flags):
            continue
        res, how, note = resolved_state(fid, None)
        photo = fl["code"] in ("unusable_image", "no_images", "unreadable_image")
        flags.append(
            {
                "id": fid, "kind": "missing" if photo else "low_confidence", "section": "household", "fieldKey": None,
                "message": fl["message"][:140], "reason": "Reported by the pipeline while processing the inputs.",
                "action": "add_photo" if photo else "confirm", "resolved": res, "resolution": how, "resolutionNote": note,
            }
        )
    return flags


def open_items(survey: dict) -> int:
    """What still needs the installer before Submit. Mirrors src/lib/open-items.ts (the contract's rule):
    fields with an open flag, untouched low-confidence or empty fields, plus open flags not tied to a field."""
    open_flags = [f for f in survey["flags"] if not f["resolved"]]
    flagged = {f["fieldKey"] for f in open_flags if f["fieldKey"]}
    by_key = {f["key"]: f for f in survey["fields"]}
    fields = [
        by_key[d["key"]]
        for d in survey["template"]["fields"]
        if d["key"] in by_key
        and (d["key"] in flagged or (by_key[d["key"]]["status"] == "ai" and (by_key[d["key"]]["confidence"] == "low" or by_key[d["key"]]["value"] is None)))
    ]
    return len(fields) + sum(1 for f in open_flags if not f["fieldKey"])


def review_overlay(survey: dict, meta: dict, settings: Settings) -> dict:
    """The stored survey with the installer's reviews applied, for the native /api/homes/... endpoints.

    Evidence, candidates and the AI status are never touched. A reviewed field gets `review_status`,
    `review_note` and the chosen `value`; the AI's value is kept as `original_value`.
    Conflict counts and `open_items` are recomputed from the current review state.
    """
    edits = meta.get("field_edits", {})
    fields = []
    for f in survey["fields"]:
        g = dict(f)
        e = edits.get(f["field"])
        if e:
            g.update(review_status=e["status"], review_note=e.get("note"), original_value=f.get("value"), value=e.get("value"))
        fields.append(g)
    conflicts = [f for f in fields if f["status"] == "conflicting"]
    shaped = {
        "template": build_template(survey, schema_for(settings)),
        "fields": _fields(survey, edits, {}),
        "flags": _flags(survey, edits, meta.get("flag_resolutions", {})),
    }
    n_open = open_items(shaped)
    metrics = {
        **(survey.get("metrics") or {}),
        "conflicting_fields": sum(1 for f in conflicts if not f.get("review_status")),
        "resolved_conflicts": sum(1 for f in conflicts if f.get("review_status")),
        "open_items": n_open,
    }
    return {**survey, "fields": fields, "metrics": metrics, "open_items": n_open}


async def overviews(repo: Repository, settings: Settings, homes: list[dict]) -> dict[str, dict]:
    """status and open_items per home for the native list, with two bulk queries instead of two per home."""
    ids = [h["id"] for h in homes]
    surveys, runs = await asyncio.gather(repo.latest_surveys_for_homes(ids), repo.latest_runs_for_homes(ids))
    out: dict[str, dict] = {}
    for h in homes:
        row, run = surveys.get(h["id"]), runs.get(h["id"])
        survey = row["result"] if row else None
        status = _status(h, run, survey)
        out[h["id"]] = {
            "status": status,
            "open_items": review_overlay(survey, _meta(h), settings)["open_items"] if status == "review" and survey else 0,
        }
    return out


def _review_value(value: Any, unit: str | None) -> Any:
    """'63 A' for a field measured in A is stored as the number 63; anything else is stored as given."""
    if isinstance(value, str):
        s = value.strip()
        m = re.match(r"^([-+]?\d+(?:[.,]\d+)?)\s*(.*)$", s)
        if m and unit and m.group(2).strip().casefold() == unit.strip().casefold():
            num = float(m.group(1).replace(",", "."))
            return int(num) if num.is_integer() else num
        return s
    return value


def _status(home: dict, run: dict | None, survey: dict | None) -> str:
    if _meta(home).get("submitted_at"):
        return "submitted"
    if run and run["status"] in ("queued", "running"):
        return "processing"
    return "review" if survey else "capturing"


async def build_survey(repo: Repository, storage: Storage, settings: Settings, home: dict) -> dict:
    home_id = UUID(home["id"])
    assets, row, run = await asyncio.gather(repo.list_assets(home_id), repo.get_latest_survey(home_id), repo.latest_run_for_home(home_id))
    survey = row["result"] if row else None
    obs: dict[str, dict] = {}
    if survey:
        src = run if run and str(run["id"]) == str(survey["run_id"]) else await repo.get_run(UUID(survey["run_id"]))
        obs = {o["id"]: o for o in (src or {}).get("observations") or []}
    meta = _meta(home)
    edits = meta.get("field_edits", {})
    images = sorted((a for a in assets if a["kind"] == "image"), key=lambda a: a["created_at"])
    photos, memo = await asyncio.gather(asyncio.gather(*(_photo(storage, a) for a in images)), _memo(storage, assets))
    return {
        "id": home["id"],
        "address": meta.get("address") or home["label"],
        "customerName": meta.get("customer_name", ""),
        "status": _status(home, run, survey),
        "createdAt": _iso(home["created_at"]),
        "scheduledAt": _iso(meta.get("scheduled_at")),
        "submittedAt": _iso(meta.get("submitted_at")),
        "template": build_template(survey, schema_for(settings)),
        "photos": list(photos),
        "memo": memo,
        "fields": _fields(survey, edits, obs),
        "flags": _flags(survey, edits, meta.get("flag_resolutions", {})),
    }


# ---------------------------------------------------------------- template / surveys
@frontend.get("/template")
async def get_template(settings: Settings = Depends(get_app_settings)) -> dict:
    return build_template(None, schema_for(settings))


@frontend.get("/surveys")
async def list_surveys(
    repo: Repository = Depends(get_repo), storage: Storage = Depends(get_storage), settings: Settings = Depends(get_app_settings)
) -> list[dict]:
    homes = (await repo.list_homes(30))
    built = await asyncio.gather(*(build_survey(repo, storage, settings, h) for h in homes), return_exceptions=True)
    out = []
    for b in built:
        if isinstance(b, Exception):
            continue
        out.append(
            {
                "id": b["id"], "address": b["address"], "customerName": b["customerName"], "status": b["status"],
                "createdAt": b["createdAt"], "scheduledAt": b["scheduledAt"], "photoCount": len(b["photos"]), "openFlags": sum(not f["resolved"] for f in b["flags"]),
                "openItems": open_items(b) if b["status"] == "review" else 0,
            }
        )
    return out


@frontend.post("/surveys", status_code=201)
async def create_survey(
    body: CreateSurvey, repo: Repository = Depends(get_repo), storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_app_settings),
) -> dict:
    address = body.address.strip()
    if not address or len(address) > 200:
        raise InvalidInputError("address is required (max 200 characters)")
    home = await repo.create_home(address, {"address": address, "customer_name": body.customerName.strip()[:200]})
    log.info("survey created id=%s", home["id"])
    return await build_survey(repo, storage, settings, home)


@frontend.get("/surveys/{survey_id}", responses={404: {"description": "Survey not found"}})
async def get_survey(
    survey_id: UUID, repo: Repository = Depends(get_repo), storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_app_settings),
) -> dict:
    return await build_survey(repo, storage, settings, await _home(repo, survey_id))


# ---------------------------------------------------------------- photos
@frontend.post("/surveys/{survey_id}/photos", status_code=201)
async def upload_photo(
    survey_id: UUID,
    file: UploadFile = File(...),
    section: str | None = Form(default=None),
    repo: Repository = Depends(get_repo),
    storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_app_settings),
) -> dict:
    await _home(repo, survey_id)
    v = await validate_upload(file, settings.max_upload_bytes)
    if v.kind.value != "image":
        raise InvalidInputError("Only photos can be uploaded here", code="not_an_image")
    asset = await _store(repo, storage, survey_id, v, {"section": (section or "").strip()[:50] or None})
    return await _photo(storage, asset)


async def _photo_asset(repo: Repository, survey_id: UUID, photo_id: UUID) -> dict:
    a = await repo.get_asset(photo_id)
    if a is None or a["home_id"] != str(survey_id) or a["kind"] != "image":
        raise NotFoundError("Unknown photo")
    return a


@frontend.patch("/surveys/{survey_id}/photos/{photo_id}")
async def retag_photo(
    survey_id: UUID, photo_id: UUID, body: UpdatePhoto, repo: Repository = Depends(get_repo), storage: Storage = Depends(get_storage)
) -> dict:
    await _home(repo, survey_id)
    a = await _photo_asset(repo, survey_id, photo_id)
    a = await repo.update_asset(photo_id, {"metadata": {**(a.get("metadata") or {}), "section": body.section}})
    return await _photo(storage, a)


@frontend.delete("/surveys/{survey_id}/photos/{photo_id}")
async def delete_photo(
    survey_id: UUID, photo_id: UUID, repo: Repository = Depends(get_repo), storage: Storage = Depends(get_storage)
) -> dict:
    await _home(repo, survey_id)
    await _drop_asset(repo, storage, await _photo_asset(repo, survey_id, photo_id))
    return {"ok": True}


# ---------------------------------------------------------------- memo
@frontend.post("/surveys/{survey_id}/memo", status_code=201)
async def save_memo(
    survey_id: UUID,
    audio: UploadFile | None = File(default=None),
    durationSec: str | None = Form(default=None),
    notes: str | None = Form(default=None),
    liveTranscript: str | None = Form(default=None),
    repo: Repository = Depends(get_repo),
    storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_app_settings),
) -> dict:
    """Replaces the home's memo. Audio and typed notes are stored as separate assets."""
    await _home(repo, survey_id)
    new: list[tuple[ValidatedAsset, dict]] = []
    if audio is not None and audio.filename:
        v = await validate_upload(audio, settings.max_upload_bytes)
        if v.kind.value != "audio":
            raise InvalidInputError("audio must be an audio file", code="not_audio")
        try:
            dur = float(durationSec) if durationSec else None
        except ValueError:
            dur = None
        meta: dict[str, Any] = {"origin": "memo", "duration_sec": dur}
        if (liveTranscript or "").strip():
            meta["live_transcript"] = liveTranscript.strip()[:20_000]
        new.append((v, meta))
    note = validate_notes(notes)
    raw = (liveTranscript or "").strip()
    if new and note is not None and raw:
        # Each spoken statement is extracted once. The recording was already transcribed through /transcribe:
        #  - notes unchanged: the audio asset carries that transcript, so no separate text asset is stored.
        #  - notes edited or extended by the installer: those notes are the memo text. The audio is kept for
        #    playback but not extracted again.
        if _squash(note.data.decode("utf-8", "replace")) == _squash(raw):
            note = None
        else:
            new[0][1]["covered_by_notes"] = True
    if note is not None:
        new.append((note, {"origin": "memo"}))
    if not new:
        raise InvalidInputError("Provide a recording or typed notes", code="no_input")
    old = [a for a in await repo.list_assets(survey_id) if _is_memo_asset(a)]
    stored = [await _store(repo, storage, survey_id, v, m) for v, m in new]
    for a in old:
        await _drop_asset(repo, storage, a)
    return await _memo(storage, stored)  # type: ignore[return-value]


@frontend.post(
    "/surveys/{survey_id}/transcribe",
    responses={503: {"description": "Speech-to-text not configured"}, 502: {"description": "Speech provider failed"}},
)
async def transcribe(
    survey_id: UUID,
    request: Request,
    audio: UploadFile = File(...),
    repo: Repository = Depends(get_repo),
    settings: Settings = Depends(get_app_settings),
) -> dict:
    """Speech-to-text for a recording (Whisper). Nothing is stored; the audio is saved later with the memo."""
    await _home(repo, survey_id)
    speech = getattr(request.app.state, "speech", None)
    if speech is None:
        raise AppError(
            "Speech-to-text is not configured on the server (OPENAI_API_KEY is missing). Type your notes instead.",
            code="transcription_unavailable",
            status_code=503,
        )
    v = await validate_upload(audio, settings.max_upload_bytes)
    if v.kind.value != "audio":
        raise InvalidInputError("audio must be an audio file", code="not_audio")
    try:
        t = await speech.transcribe(v.data, v.mime_type, v.filename)
    except ProviderError as exc:
        log.warning("transcription failed kind=%s", exc.kind)
        raise AppError("Transcription failed. Please try again or type your notes.", code=f"transcription_{exc.kind}", status_code=502) from exc
    return {"transcript": t.text, "language": t.language}


# ---------------------------------------------------------------- processing
def _processing(run: dict | None, survey: dict | None, sections: list[str], photos: list[dict], has_memo: bool) -> dict:
    if run is None:
        done = survey is not None
        return {"stage": "done" if done else "queued", "progress": 1 if done else 0, "message": "Draft survey ready" if done else "Not started",
                "sections": [{"section": s, "state": "done" if done else "pending"} for s in sections], "current": None}
    stage = run.get("stage") or "queued"
    status = run["status"]
    tagged = {p["section"] for p in photos}
    if status in ("completed", "partial") and stage == "survey_complete":
        return {"stage": "done", "progress": 1, "message": "Draft survey ready",
                "sections": [{"section": s, "state": "done"} for s in sections], "current": None}
    if status == "failed":
        errs = run.get("errors") or []
        msg = "; ".join(str(e.get("message") or e.get("code")) for e in errs)[:200] or "Processing failed"
        return {"stage": "failed", "progress": 1, "message": msg, "sections": [{"section": s, "state": "pending"} for s in sections], "current": None}
    if stage in ("reconciling", "validating", "persisting"):
        prog = {"reconciling": 0.7, "validating": 0.9, "persisting": 0.95}[stage]
        return {"stage": "cross_checking", "progress": prog, "message": "Cross-checking photos against the memo",
                "sections": [{"section": s, "state": "done"} for s in sections], "current": None}
    if stage == "extracting":
        cur = {"kind": "photo", "photoId": photos[0]["id"]} if photos else ({"kind": "memo", "quote": None} if has_memo else None)
        return {"stage": "reading_photos" if photos else "transcribing", "progress": 0.35,
                "message": "Reading photos and the memo" if has_memo else "Reading photos",
                "sections": [{"section": s, "state": "running" if s in tagged else "pending"} for s in sections], "current": cur}
    return {"stage": "queued", "progress": 0.05, "message": "Starting", "sections": [{"section": s, "state": "pending"} for s in sections], "current": None}


async def _status_for(repo: Repository, storage: Storage, settings: Settings, home: dict, run: dict | None = None) -> dict:
    home_id = UUID(home["id"])
    run = run or await repo.latest_run_for_home(home_id)
    row = await repo.get_latest_survey(home_id)
    survey = row["result"] if row else None
    assets = await repo.list_assets(home_id)
    photos = [{"id": a["id"], "section": (a.get("metadata") or {}).get("section")} for a in assets if a["kind"] == "image"]
    sections = [s["key"] for s in build_template(survey, schema_for(settings))["sections"]]
    return _processing(run, survey, sections, photos, any(_is_memo_asset(a) for a in assets))


@frontend.post("/surveys/{survey_id}/generate", status_code=202, responses={503: {"description": "AI provider not configured"}})
async def generate(
    survey_id: UUID, request: Request, repo: Repository = Depends(get_repo), storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_app_settings),
) -> dict:
    home = await _home(repo, survey_id)
    run = await _start_run(survey_id, request, repo, settings)
    return await _status_for(repo, storage, settings, home, run.model_dump(mode="json"))


@frontend.get("/surveys/{survey_id}/status")
async def status(
    survey_id: UUID, repo: Repository = Depends(get_repo), storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_app_settings),
) -> dict:
    return await _status_for(repo, storage, settings, await _home(repo, survey_id))


# ---------------------------------------------------------------- installer edits
async def _save_meta(repo: Repository, home: dict, mutate) -> dict:
    meta = _meta(home)
    mutate(meta)
    return await repo.update_home_metadata(UUID(home["id"]), meta)


@frontend.patch("/surveys/{survey_id}/fields/{key}")
async def update_field(
    survey_id: UUID, key: str, body: UpdateField, repo: Repository = Depends(get_repo), storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_app_settings),
) -> dict:
    if body.status not in ("confirmed", "edited", "not_available"):
        raise InvalidInputError("status must be confirmed, edited or not_available")
    home = await _home(repo, survey_id)
    survey = await build_survey(repo, storage, settings, home)
    current = next((f for f in survey["fields"] if f["key"] == key), None)
    if current is None:
        raise NotFoundError("Unknown field")
    value = None if body.status == "not_available" else body.value
    if body.status == "confirmed" and body.value is None:
        value = current["value"]
    edit = {"value": value, "status": body.status, "at": _now()}
    await _save_meta(repo, home, lambda m: m.setdefault("field_edits", {}).__setitem__(key, edit))
    return {**current, "value": value, "status": body.status}


@frontend.patch(
    "/homes/{home_id}/survey/fields/{field}",
    response_model=SurveyResult,
    responses={404: {"description": "Home, survey or field not found"}, 422: {"description": "Invalid review"}},
)
async def review_field(
    home_id: UUID, field: str, body: FieldReview, repo: Repository = Depends(get_repo), settings: Settings = Depends(get_app_settings)
) -> dict:
    """Record the installer's decision on one field, for example which side of a photo/memo conflict is right.

    The AI output (status, evidence, candidates) is preserved. The decision is stored in homes.metadata and
    overlaid on every read, so conflict counts and `open_items` update immediately and the same decision shows
    in the web app. Returns the updated survey.
    """
    home = await _home(repo, home_id)
    row = await repo.get_latest_survey(home_id)
    if row is None:
        raise NotFoundError("No survey available yet", code="survey_not_ready")
    survey = row["result"]
    current = next((f for f in survey["fields"] if f["field"] == field), None)
    if current is None:
        raise NotFoundError("Unknown field")
    note = (body.note or "").strip() or None
    meta = _meta(home)
    shown = (meta.get("field_edits", {}).get(field) or {}).get("value", current.get("value"))
    if body.review_status == "not_available":
        if note is None:
            raise InvalidInputError("A note explaining why the field is not available is required", code="note_required")
        value = None
    else:
        value = _review_value(body.value if body.value is not None else shown, current.get("unit"))
        if value is None or value == "":
            raise InvalidInputError("Provide the value you are confirming or editing", code="value_required")
    edit = {"value": value, "status": body.review_status, "note": note, "at": _now()}
    await _save_meta(repo, home, lambda m: m.setdefault("field_edits", {}).__setitem__(field, edit))
    meta.setdefault("field_edits", {})[field] = edit
    log.info("field reviewed home=%s field=%s status=%s", home_id, field, body.review_status)
    return review_overlay(survey, meta, settings)


@frontend.post("/surveys/{survey_id}/flags/{flag_id}/resolve")
async def resolve_flag(
    survey_id: UUID, flag_id: str, body: ResolveFlag, request: Request, repo: Repository = Depends(get_repo),
    storage: Storage = Depends(get_storage), settings: Settings = Depends(get_app_settings),
) -> dict:
    if body.resolution not in ("added_evidence", "not_available", "confirmed"):
        raise InvalidInputError("resolution must be added_evidence, not_available or confirmed")
    home = await _home(repo, survey_id)
    survey = await build_survey(repo, storage, settings, home)
    flag = next((f for f in survey["flags"] if f["id"] == flag_id), None)
    if flag is None:
        raise NotFoundError("Unknown flag")
    if body.resolution == "not_available" and not (body.note or "").strip():
        raise InvalidInputError("A reason is required when marking a field not available")
    record = {"resolution": body.resolution, "note": (body.note or None), "at": _now()}

    def apply(m: dict) -> None:
        m.setdefault("flag_resolutions", {})[flag_id] = record
        if flag["fieldKey"] and body.resolution != "added_evidence":
            cur = next((f for f in survey["fields"] if f["key"] == flag["fieldKey"]), None)
            st = "not_available" if body.resolution == "not_available" else "confirmed"
            m.setdefault("field_edits", {})[flag["fieldKey"]] = {
                "value": None if st == "not_available" else (cur or {}).get("value"), "status": st, "note": body.note, "at": _now(),
            }

    home = await _save_meta(repo, home, apply)
    if body.resolution == "added_evidence":
        if body.photoId:
            a = await _photo_asset(repo, survey_id, UUID(body.photoId))
            await repo.update_asset(UUID(a["id"]), {"metadata": {**(a.get("metadata") or {}), "section": flag["section"]}})
        if (n := validate_notes(body.note)) is not None:
            await _store(repo, storage, survey_id, n, {"origin": "flag_note", "flag": flag_id})
        # Re-run the pipeline with the new evidence and wait, so the response already contains the updated survey.
        started = await _start_run(survey_id, request, repo, settings)
        for _ in range(150):
            run = await repo.get_run(UUID(str(started.id)))
            if run and run["status"] not in ("queued", "running"):
                break
            await asyncio.sleep(1)
        home = await _home(repo, survey_id)
    return await build_survey(repo, storage, settings, home)


@frontend.post("/surveys/{survey_id}/submit")
async def submit(
    survey_id: UUID, repo: Repository = Depends(get_repo), storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_app_settings),
) -> dict:
    home = await _home(repo, survey_id)
    current = await build_survey(repo, storage, settings, home)
    if current["status"] == "submitted":
        return current
    if open_items(current) > 0:
        raise AppError("Resolve every open item before submitting.", code="OPEN_ITEMS", status_code=409)
    home = await _save_meta(repo, home, lambda m: m.setdefault("submitted_at", _now()))
    return await build_survey(repo, storage, settings, home)


# ---------------------------------------------------------------- evaluation
@frontend.get("/surveys/{survey_id}/accuracy", responses={404: {"description": "No installer survey on file"}})
async def accuracy(
    survey_id: UUID, repo: Repository = Depends(get_repo), settings: Settings = Depends(get_app_settings)
) -> dict:
    """Ground truth is read only here, from GROUND_TRUTH_DIR, never by the pipeline."""
    await _home(repo, survey_id)
    row = await repo.get_latest_survey(survey_id)
    truth = load_ground_truth(settings.ground_truth_dir, str(survey_id))
    if row is None or not truth:
        raise NotFoundError("No installer survey on file for this home", code="no_ground_truth")
    res = evaluate(row["result"], truth)
    labels = {f["field"]: f for f in row["result"]["fields"]}
    rows = []
    for group, result in (("correct_fields", "match"), ("incorrect_fields", "miss"), ("missing_fields", "not_predicted")):
        for r in res.get(group, []):
            f = labels.get(r["field"], {})
            rows.append(
                {
                    "key": r["field"], "label": f.get("label", r["field"]), "section": _section_of(f.get("category", "")),
                    "predicted": _prim(r.get("predicted")), "actual": _prim(r["expected"]), "result": result,
                }
            )
    c = res["counts"]
    return {"surveyId": str(survey_id), "score": res["field_accuracy"] or 0, "matched": c["correct"], "total": c["reference_fields"], "rows": rows}


