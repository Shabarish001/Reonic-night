"""Pydantic contracts shared by API, pipeline and persistence (SPEC sections 4-7)."""
from datetime import datetime
from enum import Enum
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class AssetKind(str, Enum):
    image = "image"
    audio = "audio"
    text = "text"


class RunStatus(str, Enum):
    queued = "queued"
    running = "running"
    completed = "completed"
    partial = "partial"
    failed = "failed"


class Readiness(str, Enum):
    ready_for_review = "ready_for_review"
    needs_information = "needs_information"


class FieldStatus(str, Enum):
    observed = "observed"
    inferred = "inferred"
    uncertain = "uncertain"
    conflicting = "conflicting"
    missing = "missing"
    not_applicable = "not_applicable"


class Confidence(str, Enum):
    high = "high"
    medium = "medium"
    low = "low"
    none = "none"


class FlagSeverity(str, Enum):
    info = "info"
    warning = "warning"
    blocking = "blocking"


class SourceType(str, Enum):
    image = "image"
    memo = "memo"  # transcript or typed notes


# ---------- Observations and evidence ----------

class BoundingBox(BaseModel):
    """Normalised 0-1 image coordinates. Only set when the provider supports it."""
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    width: float = Field(gt=0, le=1)
    height: float = Field(gt=0, le=1)


class Legibility(str, Enum):
    clear = "clear"
    partial = "partial"
    unreadable = "unreadable"


class Observation(BaseModel):
    """An atomic fact extracted from one asset, before mapping to schema fields."""
    id: str = Field(min_length=1)
    home_id: UUID
    run_id: UUID
    asset_id: UUID
    source_type: SourceType
    asset_kind: str | None = None  # image | audio | text (the uploaded asset type)
    statement: str = Field(min_length=1)
    quote: str | None = None  # exact visible marking or transcript quote
    # Text sources only: True if the quote was found verbatim in the source text, False if not
    # (quote is then dropped). None for images, which cannot be checked deterministically.
    quote_verified: bool | None = None
    legibility: Legibility = Legibility.clear
    image_type: str | None = None  # content-based classification of the source image
    field_hints: list[str] = []  # schema field keys this fact may relate to (not an assignment)
    bbox: BoundingBox | None = None
    timestamp_start_s: float | None = Field(default=None, ge=0)
    timestamp_end_s: float | None = Field(default=None, ge=0)


class EvidenceRef(BaseModel):
    asset_id: UUID
    type: str = "image"  # asset kind: image | audio | text
    source: str = ""  # human-readable origin, e.g. "photo: fuse board", "typed notes"
    observation: str = ""  # the extracted observation statement
    observation_id: str = Field(min_length=1)
    excerpt: str | None = None  # exact visible marking or transcript quote
    # What this source alone says. For a conflicting field: the competing value this item supports
    # (null if it supports none of them). For other fields: the field's value.
    value: Any | None = None


class Flag(BaseModel):
    code: str = Field(min_length=1)
    message: str
    severity: FlagSeverity = FlagSeverity.warning
    field_key: str | None = None


class Candidate(BaseModel):
    value: Any
    evidence: list[EvidenceRef] = []


# ---------- Survey ----------

class FieldResult(BaseModel):
    field: str  # dynamic key, e.g. "electrical.main_fuse_rating"
    label: str = ""
    category: str
    value: Any | None = None
    unit: str | None = None
    status: FieldStatus = FieldStatus.missing
    confidence: Confidence = Confidence.none
    evidence: list[EvidenceRef] = []
    flags: list[Flag] = []
    follow_up: str | None = None
    candidates: list[Candidate] = []
    conflict_reason: str | None = None  # why sources disagree (only when status is conflicting)
    # Installer review, overlaid at read time from homes.metadata. The AI output above is never changed.
    review_status: Literal["confirmed", "edited", "not_available"] | None = None
    review_note: str | None = None
    original_value: Any | None = None  # the AI's value before an installer edit

    @model_validator(mode="after")
    def _check_consistency(self):
        if not self.label:
            self.label = self.field.split(".")[-1].replace("_", " ").capitalize()
        if self.review_status is not None:
            return self  # an installer decision may set a value on a field the AI left open
        s = self.status
        if s in (FieldStatus.missing, FieldStatus.conflicting, FieldStatus.not_applicable) and self.value is not None:
            raise ValueError(f"value must be null when status is {s.value}")
        if s in (FieldStatus.observed, FieldStatus.inferred) and (self.value is None or not self.evidence):
            raise ValueError(f"status {s.value} requires a value and evidence")
        return self


class RunMetrics(BaseModel):
    model_config = ConfigDict(extra="allow")
    total_seconds: float | None = None
    stage_seconds: dict[str, float] = {}


class SurveyResult(BaseModel):
    home_id: UUID
    run_id: UUID
    schema_version: str
    provisional: bool = False  # True when fields were generated dynamically (no installer schema)
    status: RunStatus
    readiness: Readiness
    fields: list[FieldResult]
    flags: list[Flag] = []
    metrics: RunMetrics = RunMetrics()
    open_items: int | None = None  # what still needs the installer before submit (computed at read time)


# ---------- Reconciliation output (model returns this; deterministic validation follows) ----------
Primitive = str | float | bool | None


class ReconFlag(BaseModel):
    code: str
    message: str
    severity: Literal["info", "warning", "blocking"] = "warning"


class ReconCandidate(BaseModel):
    value: Primitive = None
    observation_ids: list[str] = []


class ReconField(BaseModel):
    field: str = Field(description="Field key. For a defined schema use its exact key; otherwise category.snake_case_name.")
    label: str
    category: str
    unit: str | None = None
    value: Primitive = Field(default=None, description="Null unless status is observed, inferred or uncertain.")
    status: Literal["observed", "inferred", "uncertain", "conflicting", "missing"]
    confidence: Literal["high", "medium", "low"]
    observation_ids: list[str] = Field(default=[], description="IDs of the observations that support the value. Empty for missing.")
    candidates: list[ReconCandidate] = Field(default=[], description="For conflicting: each competing value with its observation IDs.")
    follow_up: str | None = Field(default=None, description="Concrete question for the installer when missing, uncertain or conflicting.")
    flags: list[ReconFlag] = []


class ReconOutput(BaseModel):
    fields: list[ReconField] = []
    flags: list[ReconFlag] = []


# ---------- Model output (what the AI provider returns; validated before use) ----------
class RawObservation(BaseModel):
    statement: str = Field(min_length=1, description="One atomic fact, stated neutrally.")
    quote: str | None = Field(default=None, description="Exact visible text/marking or exact transcript words. Null if none.")
    legibility: Legibility = Legibility.clear
    field_hints: list[str] = Field(default=[], description="Schema field keys this fact may relate to. Only keys from the provided list.")


class ImageExtraction(BaseModel):
    image_type: str = Field(description="What the photo shows, by content (e.g. roof, meter, fuse board, boiler, other).")
    image_quality: Literal["good", "poor", "unusable"]
    observations: list[RawObservation] = []
    issues: list[str] = Field(default=[], description="Blur, glare, cropped labels, unreadable text, unknown equipment.")


class TextExtraction(BaseModel):
    observations: list[RawObservation] = []
    issues: list[str] = []


class PipelineRunOut(BaseModel):
    id: UUID
    home_id: UUID
    schema_version: str
    status: RunStatus
    stage: str | None = None
    errors: list[dict[str, Any]] = []
    metrics: dict[str, Any] = {}
    observations: list[Observation] = []
    created_at: datetime
    completed_at: datetime | None = None
    survey: SurveyResult | None = None


# ---------- Survey schema definition ----------

FieldType = Literal["string", "number", "integer", "boolean", "enum", "list"]


class SchemaField(BaseModel):
    key: str = Field(pattern=r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")
    category: str
    label: str | None = None
    type: FieldType
    unit: str | None = None
    required: bool = False
    applicable_when: str | None = None  # explicit rule; required to justify not_applicable
    allowed_values: list[Any] | None = None
    description: str | None = None

    @model_validator(mode="after")
    def _enum_needs_values(self):
        if self.type == "enum" and not self.allowed_values:
            raise ValueError("enum fields require allowed_values")
        return self


class SurveySchema(BaseModel):
    version: str = Field(min_length=1)
    description: str | None = None
    status: Literal["placeholder", "draft", "active"] = "draft"
    categories: list[str]
    fields: list[SchemaField]

    @model_validator(mode="after")
    def _check_fields(self):
        keys = [f.key for f in self.fields]
        if len(keys) != len(set(keys)):
            raise ValueError("duplicate field keys")
        unknown = {f.category for f in self.fields} - set(self.categories)
        if unknown:
            raise ValueError(f"fields use undeclared categories: {sorted(unknown)}")
        return self


# ---------- API I/O ----------

class HomeCreate(BaseModel):
    label: str = Field(min_length=1, max_length=200)
    metadata: dict[str, Any] = {}


class HomeOut(BaseModel):
    id: UUID
    label: str
    created_at: datetime
    metadata: dict[str, Any] = {}
    status: str | None = None  # capturing | processing | review | submitted (list endpoint only)
    open_items: int | None = None  # items left before submit (list endpoint only)


class FieldReview(BaseModel):
    """Installer decision on one survey field (PATCH /api/homes/{id}/survey/fields/{field})."""

    value: str | float | int | bool | None = None
    review_status: Literal["confirmed", "edited", "not_available"]
    note: str | None = Field(default=None, max_length=1000)


class AssetOut(BaseModel):
    id: UUID
    home_id: UUID
    kind: AssetKind
    storage_path: str
    mime_type: str
    metadata: dict[str, Any] = {}
    created_at: datetime


class AssetsCreated(BaseModel):
    assets: list[AssetOut]


class RunCreate(BaseModel):
    home_id: UUID


class SignedUrl(BaseModel):
    asset_id: UUID
    kind: AssetKind
    mime_type: str
    url: str
    expires_in: int


class EvaluationRequest(BaseModel):
    ground_truth: Any  # {"field": value} | {"fields": ...} | [{"field": ..., "value": ...}]


class ErrorBody(BaseModel):
    code: str
    message: str
    details: Any | None = None


class ErrorResponse(BaseModel):
    error: ErrorBody




