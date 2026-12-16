import json
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.config import Settings
from app.models.contracts import (
    Confidence,
    EvidenceRef,
    FieldResult,
    FieldStatus,
    SchemaField,
    SurveySchema,
)
from app.services.survey_schema import load_survey_schema


def ev():
    return EvidenceRef(asset_id=uuid4(), observation_id="obs_1", excerpt="63A")


def test_observed_requires_value_and_evidence():
    FieldResult(field="a.b", category="a", value=63, status=FieldStatus.observed, confidence=Confidence.high, evidence=[ev()])
    with pytest.raises(ValidationError):
        FieldResult(field="a.b", category="a", value=63, status=FieldStatus.observed)
    with pytest.raises(ValidationError):
        FieldResult(field="a.b", category="a", status=FieldStatus.observed, evidence=[ev()])


@pytest.mark.parametrize("status", [FieldStatus.missing, FieldStatus.conflicting, FieldStatus.not_applicable])
def test_unresolved_statuses_must_be_null(status):
    FieldResult(field="a.b", category="a", status=status)
    with pytest.raises(ValidationError):
        FieldResult(field="a.b", category="a", value=1, status=status)


def test_missing_field_defaults():
    f = FieldResult(field="a.b", category="a")
    assert f.status == FieldStatus.missing and f.confidence == Confidence.none and f.value is None


def test_schema_rejects_duplicates_and_unknown_category():
    base = {"key": "roof.pitch", "category": "roof", "type": "number"}
    with pytest.raises(ValidationError):
        SurveySchema(version="1", categories=["roof"], fields=[base, base])
    with pytest.raises(ValidationError):
        SurveySchema(version="1", categories=["x"], fields=[base])


def test_schema_field_validation():
    with pytest.raises(ValidationError):
        SchemaField(key="nodot", category="a", type="string")
    with pytest.raises(ValidationError):
        SchemaField(key="a.b", category="a", type="enum")


def test_bundled_schema_loads_and_is_versioned():
    s = load_survey_schema()
    assert s.version and s.status == "placeholder"


def test_custom_schema_file_and_bad_file(tmp_path):
    good = tmp_path / "s.json"
    good.write_text(json.dumps({
        "version": "t1", "categories": ["roof"],
        "fields": [{"key": "roof.area", "category": "roof", "type": "number", "unit": "m2"}],
    }))
    assert load_survey_schema(good).fields[0].unit == "m2"
    bad = tmp_path / "bad.json"
    bad.write_text("{not json")
    with pytest.raises(ValueError):
        load_survey_schema(bad)


def test_config_validation():
    errs = Settings(_env_file=None).config_errors()
    assert len(errs) == 3
    ok = Settings(_env_file=None, api_key="s3cret", supabase_url="https://x.supabase.co", supabase_service_role_key="k")
    assert ok.config_errors() == []
    wild = Settings(_env_file=None, api_key="s", supabase_url="https://x", supabase_service_role_key="k", cors_origins="*")
    assert any("CORS" in e for e in wild.config_errors())


def test_cors_origins_parsed_from_csv():
    s = Settings(_env_file=None, cors_origins="http://a.com, http://b.com")
    assert s.cors_origins == ["http://a.com", "http://b.com"]

