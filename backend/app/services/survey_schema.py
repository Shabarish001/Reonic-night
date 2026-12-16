import json
from functools import lru_cache
from pathlib import Path

from pydantic import ValidationError

from app.config import Settings
from app.models.contracts import SurveySchema

DEFAULT_PATH = Path(__file__).resolve().parent.parent / "schemas" / "site_survey.json"


def load_survey_schema(path: str | Path | None = None) -> SurveySchema:
    """Load and validate a versioned survey schema. Raises ValueError with a clear message."""
    p = Path(path) if path else DEFAULT_PATH
    try:
        return SurveySchema.model_validate(json.loads(p.read_text(encoding="utf-8")))
    except (OSError, json.JSONDecodeError, ValidationError) as exc:
        raise ValueError(f"Invalid survey schema at {p}: {exc}") from exc


@lru_cache
def get_survey_schema(path: str = "") -> SurveySchema:
    return load_survey_schema(path or None)


def schema_for(settings: Settings) -> SurveySchema:
    return get_survey_schema(settings.survey_schema_path)
