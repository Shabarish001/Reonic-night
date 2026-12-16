"""Provider interfaces. Pipeline code depends only on these, never on a vendor."""
from dataclasses import dataclass, field
from typing import Protocol, TypeVar

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


class ProviderError(Exception):
    """A provider call failed after bounded retries. `kind` is stable for metrics and flags."""

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind  # timeout | rate_limited | upstream | invalid_output | auth | bad_request | unavailable
        self.message = message


@dataclass
class ImagePart:
    data: bytes
    mime_type: str


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    attempts: int = 1
    seconds: float = 0.0


@dataclass
class StructuredResult:
    value: BaseModel
    usage: Usage = field(default_factory=Usage)


class StructuredProvider(Protocol):
    """Multimodal model returning output validated against a Pydantic model."""

    async def extract_structured(
        self,
        *,
        system: str,
        user_text: str,
        images: list[ImagePart],
        response_model: type[T],
        max_tokens: int | None = None,
    ) -> StructuredResult: ...


class SpeechProvider(Protocol):
    async def transcribe(self, audio: bytes, mime_type: str, filename: str) -> "Transcript": ...


@dataclass
class TranscriptSegment:
    start: float
    end: float
    text: str


@dataclass
class Transcript:
    text: str
    segments: list[TranscriptSegment] = field(default_factory=list)
    language: str | None = None

