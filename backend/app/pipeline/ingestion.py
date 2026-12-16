"""Input validation for uploads: MIME allow-list, content sniffing, size limits."""
from dataclasses import dataclass

from fastapi import UploadFile

from app.errors import InvalidInputError
from app.models.contracts import AssetKind

# Accepted types are provisional until the supplied dataset is inspected (SPEC section 13).
IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}
AUDIO_TYPES = {"audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/webm", "audio/ogg"}
MAX_NOTES_CHARS = 20_000


@dataclass
class ValidatedAsset:
    kind: AssetKind
    filename: str
    mime_type: str
    data: bytes


def _sniff_image(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


async def read_limited(file: UploadFile, max_bytes: int) -> bytes:
    data = await file.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise InvalidInputError(f"File exceeds {max_bytes} bytes", code="file_too_large", status_code=413)
    return data


async def validate_upload(file: UploadFile, max_bytes: int) -> ValidatedAsset:
    declared = (file.content_type or "").split(";")[0].strip().lower()
    name = file.filename or "file"
    if declared not in IMAGE_TYPES | AUDIO_TYPES:
        raise InvalidInputError(f"Unsupported file type: {declared or 'unknown'}", code="unsupported_media_type")
    data = await read_limited(file, max_bytes)
    if not data:
        raise InvalidInputError(f"Empty file: {name}", code="empty_file")
    if declared in IMAGE_TYPES:
        sniffed = _sniff_image(data)
        if sniffed != declared:
            raise InvalidInputError(f"File content does not match declared type: {name}", code="content_mismatch")
        return ValidatedAsset(AssetKind.image, name, declared, data)
    return ValidatedAsset(AssetKind.audio, name, declared, data)


def validate_notes(notes: str | None) -> ValidatedAsset | None:
    if notes is None or not notes.strip():
        return None
    if len(notes) > MAX_NOTES_CHARS:
        raise InvalidInputError(f"Notes exceed {MAX_NOTES_CHARS} characters", code="notes_too_long")
    return ValidatedAsset(AssetKind.text, "notes.txt", "text/plain", notes.encode("utf-8"))
