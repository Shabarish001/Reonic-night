"""Evaluation of a generated survey against installer ground truth.

Deliberately independent from app.pipeline: ground truth is only ever passed to this module, never to
extraction or reconciliation. If no ground truth exists the result is `available: false`; nothing is made up.
"""
import json
import re
from pathlib import Path
from typing import Any

_NUM = re.compile(r"^\s*([-+]?\d+(?:[.,]\d+)?)\s*([a-zA-Zµ°%/²³ ]*)\s*$")
# unit -> (canonical unit, factor)
_UNITS = {
    "w": ("w", 1.0), "kw": ("w", 1000.0), "kwp": ("w", 1000.0), "wp": ("w", 1.0),
    "wh": ("wh", 1.0), "kwh": ("wh", 1000.0),
    "a": ("a", 1.0), "v": ("v", 1.0),
    "m": ("m", 1.0), "cm": ("m", 0.01), "mm": ("m", 0.001),
    "m2": ("m2", 1.0), "m²": ("m2", 1.0), "qm": ("m2", 1.0),
    "l": ("l", 1.0), "liter": ("l", 1.0), "litre": ("l", 1.0),
}
_TRUE = {"true", "yes", "ja", "y", "1"}
_FALSE = {"false", "no", "nein", "n", "0"}


def normalize_key(k: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(k).strip().lower()).strip("_")


def normalize_value(v: Any) -> Any:
    """Canonical comparable form: ('num', canonical_unit, float) | ('bool', bool) | ('text', str) | ('list', tuple)."""
    if v is None:
        return None
    if isinstance(v, bool):
        return ("bool", v)
    if isinstance(v, (int, float)):
        return ("num", "", float(v))
    if isinstance(v, (list, tuple)):
        items = [normalize_value(x) for x in v]
        return ("list", tuple(sorted(map(repr, items))))
    s = str(v).strip()
    low = s.casefold()
    if low in _TRUE:
        return ("bool", True)
    if low in _FALSE:
        return ("bool", False)
    m = _NUM.match(s)
    if m:
        unit = m.group(2).strip().casefold().replace(" ", "")
        num = float(m.group(1).replace(",", "."))
        canon, factor = _UNITS.get(unit, (unit, 1.0))
        return ("num", canon, round(num * factor, 9))
    text = re.sub(r"[^\w\s]", " ", low)
    return ("text", re.sub(r"\s+", " ", text).strip())


def values_match(pred: Any, truth: Any) -> bool:
    a, b = normalize_value(pred), normalize_value(truth)
    if a is None or b is None:
        return False
    if a == b:
        return True
    # Numbers: a bare number may match a number with a unit (unit-less on one side).
    if a[0] == "num" and b[0] == "num" and (a[1] == b[1] or "" in (a[1], b[1])):
        return abs(a[2] - b[2]) <= 1e-6 * max(1.0, abs(b[2]))
    return False


def load_ground_truth(directory: str, home_id: str) -> dict[str, Any] | None:
    """Read {home_id}.json from the evaluation-only directory. Returns a flat {field: value} map or None."""
    if not directory:
        return None
    p = Path(directory) / f"{home_id}.json"
    if not p.is_file():
        return None
    try:
        return parse_ground_truth(json.loads(p.read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return None


def parse_ground_truth(raw: Any) -> dict[str, Any]:
    """Accept {"field": value} or {"fields": {...}} or {"fields": [{"field"|"key": ..., "value": ...}]}."""
    if isinstance(raw, dict) and "fields" in raw:
        raw = raw["fields"]
    if isinstance(raw, list):
        return {str(i.get("field") or i.get("key")): i.get("value") for i in raw if isinstance(i, dict) and (i.get("field") or i.get("key"))}
    if isinstance(raw, dict):
        return dict(raw)
    raise ValueError("Unrecognised ground-truth format")


def evaluate(survey: dict[str, Any], ground_truth: dict[str, Any] | None, latency_seconds: float | None = None) -> dict[str, Any]:
    """Compare a survey result dict with reference values.

    field_accuracy = correct / reference fields with a known value (missing predictions count as incorrect).
    coverage       = populated survey fields / survey fields (not_applicable excluded).
    """
    fields = survey.get("fields", [])
    pops = [f for f in fields if f.get("status") != "not_applicable"]
    populated = [f for f in pops if f.get("value") is not None]
    coverage = {
        "populated": len(populated),
        "total": len(pops),
        "value": round(len(populated) / len(pops), 4) if pops else None,
    }
    base: dict[str, Any] = {"latency_seconds": latency_seconds, "coverage": coverage}
    if not ground_truth:
        return {**base, "available": False, "reason": "No installer ground truth available for this run; accuracy not computed."}

    index: dict[str, dict] = {}
    for f in fields:
        index[normalize_key(f.get("field", ""))] = f
        if f.get("label"):
            index.setdefault(normalize_key(f["label"]), f)

    correct, incorrect, missing, unknown = [], [], [], []
    for key, truth in ground_truth.items():
        if truth is None or (isinstance(truth, str) and not truth.strip()):
            unknown.append(key)  # reference value unknown: excluded from accuracy
            continue
        f = index.get(normalize_key(key))
        if f is None or f.get("value") is None:
            missing.append({"field": key, "expected": truth, "status": f.get("status") if f else "not_in_survey"})
        elif values_match(f["value"], truth):
            correct.append({"field": key, "expected": truth, "predicted": f["value"]})
        else:
            incorrect.append({"field": key, "expected": truth, "predicted": f["value"], "status": f.get("status")})
    known = len(correct) + len(incorrect) + len(missing)
    return {
        **base,
        "available": True,
        "field_accuracy": round(len(correct) / known, 4) if known else None,
        "counts": {"reference_fields": known, "correct": len(correct), "incorrect": len(incorrect), "missing": len(missing)},
        "correct_fields": correct,
        "incorrect_fields": incorrect,
        "missing_fields": missing,
        "excluded_unknown_reference_fields": unknown,
        "method": "Normalised text/number/unit/boolean comparison on field key (or label). Missing predictions count as incorrect. Evidence validity and conflict detection are not computed here (manual audit).",
    }
