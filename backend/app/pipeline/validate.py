"""Deterministic validation of reconciliation output (SPEC section 4, step 5).

Model output is never trusted: evidence IDs must exist in this home's context, values must fit the
schema type, unsupported claims are downgraded, and confidence is capped by evidence quality.
"""
import re
from typing import Any

from app.models.contracts import (
    Candidate,
    Confidence,
    EvidenceRef,
    FieldResult,
    FieldStatus,
    Flag,
    FlagSeverity,
    Legibility,
    Observation,
    ReconField,
    ReconFlag,
    ReconOutput,
    SchemaField,
    SurveySchema,
)
from app.pipeline.context import HomeContext

_KEY_RE = re.compile(r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")
_NUM_RE = re.compile(r"^\s*([-+]?\d+(?:[.,]\d+)?)\s*([A-Za-zµ°%/²³ ]*)\s*$")
_RANK = {Confidence.none: 0, Confidence.low: 1, Confidence.medium: 2, Confidence.high: 3}
_SEV = {"info": FlagSeverity.info, "warning": FlagSeverity.warning, "blocking": FlagSeverity.blocking}


def _flag(f: ReconFlag, field: str | None = None) -> Flag:
    return Flag(code=f.code or "flag", message=f.message, severity=_SEV.get(f.severity, FlagSeverity.warning), field_key=field)


def normalize_key(raw: str, category: str) -> str:
    key = re.sub(r"[^a-z0-9_.]+", "_", raw.strip().lower()).strip("._")
    key = re.sub(r"_+", "_", key)
    if _KEY_RE.match(key):
        return key
    cat = re.sub(r"[^a-z0-9_]+", "_", category.strip().lower()).strip("_") or "other"
    name = re.sub(r"[^a-z0-9_]+", "_", key.replace(".", "_")).strip("_") or "field"
    if not cat[0].isalpha():
        cat = "c_" + cat
    if not name[0].isalpha():
        name = "f_" + name
    return f"{cat}.{name}"


def source_label(o: Observation) -> str:
    if o.asset_kind == "audio":
        return "voice memo transcript"
    if o.asset_kind == "text" or (o.asset_kind is None and o.source_type.value == "memo"):
        return "typed notes"
    return f"photo: {o.image_type}" if o.image_type else "photo"


def evidence_for(o: Observation, value: Any = None) -> EvidenceRef:
    return EvidenceRef(
        asset_id=o.asset_id,
        type=o.asset_kind or ("image" if o.source_type.value == "image" else "text"),
        source=source_label(o),
        observation=o.statement,
        observation_id=o.id,
        excerpt=o.quote,
        value=value,
    )


def _plain(v: Any) -> Any:
    """63.0 -> 63, so every consumer shows the number the label or memo states."""
    return int(v) if isinstance(v, float) and v.is_integer() else v


def _compare_key(v: Any) -> Any:
    """Equality key for competing values: 63, 63.0, '63' and '63 A' are the same claim; '80 A' is not."""
    if isinstance(v, bool) or v is None:
        return v
    if isinstance(v, (int, float)):
        return ("n", float(v))
    s = str(v).strip()
    m = _NUM_RE.match(s)
    if m:
        return ("n", float(m.group(1).replace(",", ".")))
    return ("t", " ".join(s.casefold().split()))


def _conflict_reason(candidates: list[Candidate], unit: str | None) -> str | None:
    claims = [(c.evidence[0].source, c.value) for c in candidates if c.evidence and c.value is not None]
    if len(claims) < 2:
        return None
    u = f" {unit}" if unit else ""
    return "; ".join(f"{src} says {_plain(v)}{u}" for src, v in claims) + ". The sources disagree."


def coerce_value(value: Any, spec: SchemaField | None) -> tuple[Any, bool]:
    """Return (value, ok). With no schema spec (provisional mode) only normalise numerics."""
    if value is None:
        return None, True
    if spec is None:
        if isinstance(value, float) and value.is_integer():
            return int(value), True
        return value, True
    t = spec.type
    if t in ("number", "integer"):
        if isinstance(value, bool):
            return None, False
        num: float | None = None
        if isinstance(value, (int, float)):
            num = float(value)
        elif isinstance(value, str):
            m = _NUM_RE.match(value)
            if m:
                tail = m.group(2).strip().lower().replace(" ", "")
                unit = (spec.unit or "").lower().replace(" ", "")
                if not tail or tail == unit:
                    num = float(m.group(1).replace(",", "."))
        if num is None or (t == "integer" and not num.is_integer()):
            return None, False
        return (int(num) if t == "integer" or num.is_integer() else num), True
    if t == "boolean":
        if isinstance(value, bool):
            return value, True
        if isinstance(value, str) and value.strip().lower() in ("yes", "true", "ja", "no", "false", "nein"):
            return value.strip().lower() in ("yes", "true", "ja"), True
        return None, False
    if t == "enum":
        for a in spec.allowed_values or []:
            if str(a).strip().lower() == str(value).strip().lower():
                return a, True
        return None, False
    if t == "list":
        return (value if isinstance(value, list) else [value]), True
    return (value if isinstance(value, str) else str(value)), True


def _cap(conf: Confidence, cap: Confidence) -> Confidence:
    return conf if _RANK[conf] <= _RANK[cap] else cap


def _default_follow_up(label: str, status: FieldStatus) -> str:
    if status == FieldStatus.missing:
        return f"Please provide {label} (add a photo or a note)."
    if status == FieldStatus.conflicting:
        return f"Sources disagree on {label}. Please confirm the correct value."
    return f"Please confirm {label}."


def build_field(rf: ReconField | None, spec: SchemaField | None, key: str, ctx: HomeContext) -> FieldResult:
    label = (spec.label if spec and spec.label else None) or (rf.label if rf and rf.label else "") or key.split(".")[-1].replace("_", " ").capitalize()
    category = spec.category if spec else (rf.category if rf else key.split(".")[0])
    unit = spec.unit if spec and spec.unit else (rf.unit if rf else None)
    flags: list[Flag] = []

    if rf is None:  # schema field the model did not return
        return FieldResult(
            field=key, label=label, category=category, unit=unit, status=FieldStatus.missing, confidence=Confidence.low,
            follow_up=_default_follow_up(label, FieldStatus.missing),
            flags=[Flag(code="not_returned", message="Reconciliation returned no entry for this field", severity=FlagSeverity.info, field_key=key)],
        )

    flags.extend(_flag(f, key) for f in rf.flags)
    status = FieldStatus(rf.status)
    confidence = Confidence(rf.confidence)

    # Evidence: only IDs that exist in this home's context.
    evidence: list[EvidenceRef] = []
    seen: set[str] = set()
    dropped = 0
    for oid in rf.observation_ids:
        o = ctx.get(oid)
        if o is None:
            dropped += 1
        elif oid not in seen:
            seen.add(oid)
            evidence.append(evidence_for(o))
    if dropped:
        flags.append(Flag(code="invalid_evidence_dropped", message=f"{dropped} cited observation ID(s) do not exist for this home and were removed", severity=FlagSeverity.warning, field_key=key))

    candidates: list[Candidate] = []
    for c in rf.candidates:
        refs = [evidence_for(o, _plain(c.value)) for oid in c.observation_ids if (o := ctx.get(oid))]
        if refs:
            candidates.append(Candidate(value=_plain(c.value), evidence=refs))

    value, ok = coerce_value(rf.value, spec)
    if not ok:
        flags.append(Flag(code="type_mismatch", message=f"Value {rf.value!r} does not fit the field type; kept as a candidate only", severity=FlagSeverity.warning, field_key=key))
        if rf.value is not None and evidence:
            candidates.append(Candidate(value=rf.value, evidence=evidence))
        value = None
        if status in (FieldStatus.observed, FieldStatus.inferred):
            status = FieldStatus.uncertain

    # Safety net: two supported sources with different values are a conflict, whatever status the model chose.
    if status in (FieldStatus.observed, FieldStatus.inferred, FieldStatus.uncertain):
        distinct = {_compare_key(c.value) for c in candidates if c.value is not None and c.evidence}
        if len(distinct) >= 2:
            status, value = FieldStatus.conflicting, None
            flags.append(Flag(code="conflict_detected", message="Sources give different values, so the field was marked conflicting instead of choosing one", severity=FlagSeverity.warning, field_key=key))

    if status in (FieldStatus.observed, FieldStatus.inferred):
        if value is None or not evidence:
            flags.append(Flag(code="unsupported_claim", message="Claimed value had no valid supporting observation and was rejected", severity=FlagSeverity.warning, field_key=key))
            value, status, evidence = None, FieldStatus.missing, []
    elif status == FieldStatus.uncertain:
        if value is not None and not evidence:
            value = None
            flags.append(Flag(code="unsupported_claim", message="Tentative value had no valid supporting observation and was removed", severity=FlagSeverity.warning, field_key=key))
    elif status in (FieldStatus.missing, FieldStatus.conflicting):
        value = None
        if status == FieldStatus.missing:
            evidence = []

    if status == FieldStatus.conflicting and not candidates:
        flags.append(Flag(code="conflict_without_candidates", message="Conflict reported without verifiable competing values", severity=FlagSeverity.info, field_key=key))

    # Confidence is evidence-based, not just what the model claimed.
    legs = [ctx.get(e.observation_id).legibility for e in evidence if ctx.get(e.observation_id)]
    if status == FieldStatus.missing:
        confidence = Confidence.low
    elif status == FieldStatus.conflicting:
        confidence = Confidence.low
    else:
        if status in (FieldStatus.inferred, FieldStatus.uncertain):
            confidence = _cap(confidence, Confidence.medium)
        if legs and all(l == Legibility.unreadable for l in legs):
            confidence = _cap(confidence, Confidence.low)
        elif any(l != Legibility.clear for l in legs):
            confidence = _cap(confidence, Confidence.medium)
    if confidence == Confidence.none:
        confidence = Confidence.low

    follow_up = (rf.follow_up or "").strip() or None
    if status in (FieldStatus.missing, FieldStatus.uncertain, FieldStatus.conflicting) and not follow_up:
        follow_up = _default_follow_up(label, status)
    if status in (FieldStatus.observed, FieldStatus.inferred):
        follow_up = None
    if status == FieldStatus.missing and spec and spec.required:
        flags.append(Flag(code="required_missing", message="Required field has no supporting information", severity=FlagSeverity.blocking, field_key=key))

    # Each evidence item states what its own source says: the competing value it supports (conflict), else the field value.
    claim: dict[str, Any] = {}
    for c in candidates:
        for e in c.evidence:
            claim.setdefault(e.observation_id, c.value)
    for e in evidence:
        e.value = claim.get(e.observation_id) if status == FieldStatus.conflicting else _plain(value)

    return FieldResult(
        field=key, label=label, category=category, value=_plain(value), unit=unit, status=status, confidence=confidence,
        evidence=evidence, flags=flags, follow_up=follow_up, candidates=candidates,
        conflict_reason=_conflict_reason(candidates, unit) if status == FieldStatus.conflicting else None,
    )


def validate_survey(recon: ReconOutput | None, ctx: HomeContext, schema: SurveySchema) -> tuple[list[FieldResult], list[Flag]]:
    """Return (fields, survey-level flags). Every schema field appears, even if missing."""
    flags: list[Flag] = [_flag(f) for f in (recon.flags if recon else [])]
    by_key: dict[str, ReconField] = {}
    order: list[str] = []
    if recon:
        for rf in recon.fields:
            key = normalize_key(rf.field, rf.category)
            if key in by_key:
                flags.append(Flag(code="duplicate_field", message=f"Duplicate field {key} ignored", severity=FlagSeverity.info))
                continue
            by_key[key] = rf
            order.append(key)

    fields: list[FieldResult] = []
    if schema.fields:
        for spec in schema.fields:
            fields.append(_safe_build(by_key.get(spec.key.lower()), spec, spec.key, ctx))
        extra = [k for k in order if k not in {s.key.lower() for s in schema.fields}]
        if extra:
            flags.append(Flag(code="unknown_fields_ignored", message=f"{len(extra)} field(s) outside the schema were ignored: {', '.join(extra[:10])}", severity=FlagSeverity.info))
    else:
        for key in order:
            fields.append(_safe_build(by_key[key], None, key, ctx))
    return fields, flags


def _safe_build(rf, spec, key, ctx) -> FieldResult:
    try:
        return build_field(rf, spec, key, ctx)
    except Exception as exc:  # one bad field must not sink the survey
        label = (spec.label if spec and spec.label else None) or key
        return FieldResult(
            field=key, label=label, category=spec.category if spec else key.split(".")[0], status=FieldStatus.missing,
            confidence=Confidence.low, follow_up=_default_follow_up(label, FieldStatus.missing),
            flags=[Flag(code="field_validation_failed", message=type(exc).__name__, severity=FlagSeverity.warning, field_key=key)],
        )
