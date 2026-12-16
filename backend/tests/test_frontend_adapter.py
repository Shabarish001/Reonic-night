"""Frontend adapter: /transcribe, memo storage rules, error format and contract shapes (no network)."""
import json
from uuid import UUID

import httpx
import pytest

from app.config import Settings
from app.main import create_app
from app.models.contracts import RawObservation, TextExtraction
from app.providers.base import ProviderError, Transcript
from tests.conftest import API_KEY, HEADERS, JPEG, FakeRepo, FakeStorage
from tests.fakes import FakeProvider, img
from tests.test_extraction import png as real_png

WAV = b"RIFF" + b"\x00" * 60


class Speech:
    def __init__(self, fail=False):
        self.fail, self.calls = fail, 0

    async def transcribe(self, audio, mime_type, filename):
        self.calls += 1
        if self.fail:
            raise ProviderError("upstream", "boom")
        return Transcript("Main fuse is sixty three amps", [], language="en")


def make(speech=None, provider=None):
    repo, storage = FakeRepo(), FakeStorage()
    s = Settings(_env_file=None, api_key=API_KEY, supabase_url="https://x.supabase.co", supabase_secret_key="sb_secret_x")
    app = create_app(s, repo=repo, storage=storage, provider=provider, speech=speech)
    c = httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://t")
    return c, repo, storage, app


async def new_survey(c) -> str:
    r = await c.post("/api/surveys", json={"address": "1 Test Street", "customerName": "T"}, headers=HEADERS)
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def test_transcribe_returns_text_and_language():
    sp = Speech()
    c, *_ = make(speech=sp)
    async with c:
        sid = await new_survey(c)
        r = await c.post(f"/api/surveys/{sid}/transcribe", files={"audio": ("memo.webm", WAV, "audio/webm;codecs=opus")}, headers=HEADERS)
        assert r.status_code == 200 and r.json() == {"transcript": "Main fuse is sixty three amps", "language": "en"}
        assert sp.calls == 1


async def test_transcribe_without_speech_provider_is_a_clear_503():
    c, *_ = make(speech=None)
    async with c:
        sid = await new_survey(c)
        r = await c.post(f"/api/surveys/{sid}/transcribe", files={"audio": ("m.webm", WAV, "audio/webm")}, headers=HEADERS)
        assert r.status_code == 503
        body = r.json()
        assert body["code"] == "transcription_unavailable" and "OPENAI_API_KEY" in body["error"]  # frontend error shape


async def test_transcribe_provider_failure_is_502_and_rejects_non_audio_and_unknown_survey():
    c, *_ = make(speech=Speech(fail=True))
    async with c:
        sid = await new_survey(c)
        r = await c.post(f"/api/surveys/{sid}/transcribe", files={"audio": ("m.webm", WAV, "audio/webm")}, headers=HEADERS)
        assert r.status_code == 502 and isinstance(r.json()["error"], str)
        bad = await c.post(f"/api/surveys/{sid}/transcribe", files={"audio": ("a.jpg", JPEG, "image/jpeg")}, headers=HEADERS)
        assert bad.status_code == 422 and bad.json()["code"] == "not_audio"
        missing = await c.post("/api/surveys/00000000-0000-0000-0000-000000000000/transcribe", files={"audio": ("m.webm", WAV, "audio/webm")}, headers=HEADERS)
        assert missing.status_code == 404
        assert (await c.post(f"/api/surveys/{sid}/transcribe", files={"audio": ("m.webm", WAV, "audio/webm")})).status_code == 401


async def memo_assets(repo: FakeRepo, sid: str):
    return [a for a in repo.assets.values() if a["home_id"] == sid]


async def test_memo_unchanged_transcript_is_stored_once_on_the_audio():
    c, repo, *_ = make()
    async with c:
        sid = await new_survey(c)
        t = "Main fuse is sixty three amps"
        r = await c.post(f"/api/surveys/{sid}/memo", files={"audio": ("memo.webm", WAV, "audio/webm")}, data={"durationSec": "12", "notes": t, "liveTranscript": t}, headers=HEADERS)
        assert r.status_code == 201 and r.json()["transcript"] == t
        assets = await memo_assets(repo, sid)
        assert [a["kind"] for a in assets] == ["audio"]  # no duplicate text asset
        assert assets[0]["metadata"]["live_transcript"] == t and not assets[0]["metadata"].get("covered_by_notes")


async def test_memo_edited_transcript_uses_notes_and_skips_audio_extraction():
    c, repo, *_ = make()
    async with c:
        sid = await new_survey(c)
        await c.post(f"/api/surveys/{sid}/memo", files={"audio": ("memo.webm", WAV, "audio/webm")}, data={"notes": "Main fuse is 63 A. Two adults.", "liveTranscript": "Main fuse is sixty three"}, headers=HEADERS)
        kinds = sorted(a["kind"] for a in await memo_assets(repo, sid))
        assert kinds == ["audio", "text"]
        audio = next(a for a in await memo_assets(repo, sid) if a["kind"] == "audio")
        assert audio["metadata"]["covered_by_notes"] is True


async def test_memo_replaces_previous_and_requires_input():
    c, repo, *_ = make()
    async with c:
        sid = await new_survey(c)
        await c.post(f"/api/surveys/{sid}/memo", data={"notes": "first"}, headers=HEADERS)
        await c.post(f"/api/surveys/{sid}/memo", data={"notes": "second"}, headers=HEADERS)
        assert len(await memo_assets(repo, sid)) == 1
        empty = await c.post(f"/api/surveys/{sid}/memo", data={}, headers=HEADERS)
        assert empty.status_code == 422 and empty.json()["code"] == "no_input"


async def test_pipeline_skips_second_extraction_for_covered_audio_and_uses_transcript():
    prov = FakeProvider(
        image_results=[img()],
        text_result=TextExtraction(observations=[RawObservation(statement="Main fuse stated as sixty three amps", quote="Main fuse is sixty three amps")]),
    )
    c, repo, storage, app = make(provider=prov, speech=Speech())
    async with c:
        sid = await new_survey(c)
        await c.post(f"/api/surveys/{sid}/photos", files={"file": ("p.png", real_png(), "image/png")}, data={"section": "electrical"}, headers=HEADERS)
        await c.post(f"/api/surveys/{sid}/memo", files={"audio": ("memo.webm", WAV, "audio/webm")}, data={"notes": "Main fuse is sixty three amps", "liveTranscript": "Main fuse is sixty three amps"}, headers=HEADERS)
        r = await c.post(f"/api/surveys/{sid}/generate", headers=HEADERS)
        assert r.status_code == 202
        import asyncio

        await asyncio.gather(*app.state.tasks)
        # 1 photo extraction + 1 memo extraction (from the stored transcript) + 1 reconciliation. Whisper not called again.
        assert prov.calls == 3 and app.state.speech.calls == 0


async def test_submit_blocked_while_items_are_open_and_list_reports_open_items():
    prov = FakeProvider(image_results=[img()])
    c, repo, storage, app = make(provider=prov)
    async with c:
        sid = await new_survey(c)
        await c.post(f"/api/surveys/{sid}/photos", files={"file": ("p.png", real_png(), "image/png")}, headers=HEADERS)
        await c.post(f"/api/surveys/{sid}/generate", headers=HEADERS)
        import asyncio

        await asyncio.gather(*app.state.tasks)
        # The fake reconciliation returns no fields, so seed a survey with one open (missing) field.
        run_id = next(iter(repo.runs))
        repo.surveys[run_id]["result"]["fields"] = [
            {"field": "electrical.main_fuse", "label": "Main fuse", "category": "electrical", "value": None, "unit": "A",
             "status": "missing", "confidence": "low", "evidence": [], "flags": [], "follow_up": "Photograph the fuse", "candidates": []}
        ]
        listing = (await c.get("/api/surveys", headers=HEADERS)).json()
        item = next(s for s in listing if s["id"] == sid)
        # 1 open field (missing main fuse) + 1 loose flag (the run had no memo or notes), per src/lib/open-items.ts
        assert item["status"] == "review" and item["openItems"] == 2 and "openFlags" in item
        blocked = await c.post(f"/api/surveys/{sid}/submit", headers=HEADERS)
        assert blocked.status_code == 409 and blocked.json()["code"] == "OPEN_ITEMS" and isinstance(blocked.json()["error"], str)
        r1 = await c.post(f"/api/surveys/{sid}/flags/flag-electrical.main_fuse/resolve", json={"resolution": "not_available", "note": "No fuse"}, headers=HEADERS)
        assert r1.status_code == 200
        still = await c.post(f"/api/surveys/{sid}/submit", headers=HEADERS)
        assert still.status_code == 409  # the loose "no memo" flag is still open
        r2 = await c.post(f"/api/surveys/{sid}/flags/flag-global-no_memo/resolve", json={"resolution": "confirmed"}, headers=HEADERS)
        assert r2.status_code == 200
        ok = await c.post(f"/api/surveys/{sid}/submit", headers=HEADERS)
        assert ok.status_code == 200 and ok.json()["status"] == "submitted"


def test_conflict_evidence_carries_one_value_per_source_and_others_omit_the_key():
    from app.api.frontend import _evidence

    def ref(oid, kind, asset, excerpt):
        return {"asset_id": asset, "type": kind, "source": "s", "observation": excerpt, "observation_id": oid, "excerpt": excerpt}

    photo_a, photo_b, memo = ref("o1", "image", "a1", "MAIN FUSE"), ref("o2", "image", "a1", "63 A"), ref("o3", "text", "t1", "Main fuse is 40 A.")
    field = {
        "status": "conflicting",
        "evidence": [photo_a, photo_b, memo],
        # the heading comes first, but the item that states the value is the one the UI should show
        "candidates": [{"value": 63.0, "evidence": [photo_a, photo_b]}, {"value": 40.0, "evidence": [memo]}],
    }
    ev = _evidence(field, {})
    valued = [e for e in ev if "value" in e]
    assert [(e["kind"], e["value"]) for e in valued] == [("photo", 63), ("memo", 40)]  # 63.0 shown as 63
    assert len(ev) == 3 and "value" not in next(e for e in ev if e.get("caption") == "MAIN FUSE")  # key omitted, not null
    # A normal field never sets `value` on evidence
    plain = _evidence({"status": "observed", "evidence": [photo_b], "candidates": []}, {})
    assert plain == [{"kind": "photo", "photoId": "a1", "caption": "63 A"}]


async def test_errors_use_frontend_shape_and_contract_fields():
    c, *_ = make()
    async with c:
        nf = await c.get("/api/surveys/00000000-0000-0000-0000-000000000000", headers=HEADERS)
        assert nf.status_code == 404 and nf.json()["error"] == "Survey not found"
        # Non-frontend paths keep the structured error object
        other = await c.get("/api/runs/00000000-0000-0000-0000-000000000000", headers=HEADERS)
        assert isinstance(other.json()["error"], dict)
        sid = await new_survey(c)
        s = (await c.get(f"/api/surveys/{sid}", headers=HEADERS)).json()
        assert s["status"] == "capturing" and s["scheduledAt"] is None and s["createdAt"].endswith("Z")
        assert {"id", "address", "customerName", "template", "photos", "memo", "fields", "flags"} <= set(s)
        json.dumps(s)
        UUID(s["id"])
