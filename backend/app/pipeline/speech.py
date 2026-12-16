"""Audio memo path: Whisper transcription, then text extraction. Typed notes bypass transcription."""
import time
from uuid import UUID

from app.models.contracts import SurveySchema
from app.pipeline.vision import AssetOutcome, extract_text
from app.providers.base import ProviderError, SpeechProvider, StructuredProvider


async def process_audio(
    speech: SpeechProvider | None,
    provider: StructuredProvider,
    *,
    home_id: UUID,
    run_id: UUID,
    asset_id: UUID,
    data: bytes,
    mime_type: str,
    filename: str,
    schema: SurveySchema,
    fallback_text: str | None = None,
) -> AssetOutcome:
    """`fallback_text` is the browser-side live transcript. It is used only when Whisper is unavailable or fails."""
    fallback = (fallback_text or "").strip()

    async def use_fallback(reason: str) -> AssetOutcome:
        out = await extract_text(
            provider, home_id=home_id, run_id=run_id, asset_id=asset_id, text=fallback, schema=schema, kind="audio"
        )
        out.issues = [*out.issues, f"Transcript came from the browser live transcription ({reason})"]
        return out

    if speech is None:
        if fallback:
            return await use_fallback("no speech provider configured")
        out = AssetOutcome(asset_id=asset_id, kind="audio")
        out.error_code, out.error_message = "speech_unavailable", "No speech provider configured (OPENAI_API_KEY)"
        return out
    started = time.monotonic()
    try:
        transcript = await speech.transcribe(data, mime_type, filename)
    except ProviderError as exc:
        if fallback:
            return await use_fallback(f"Whisper failed: {exc.kind}")
        out = AssetOutcome(asset_id=asset_id, kind="audio")
        out.error_code, out.error_message = f"speech_{exc.kind}", exc.message
        out.seconds = time.monotonic() - started
        return out
    out = await extract_text(
        provider,
        home_id=home_id,
        run_id=run_id,
        asset_id=asset_id,
        text=transcript.text,
        schema=schema,
        kind="audio",
        segments=transcript.segments,
    )
    if out.error_code == "empty_text":
        out.error_code, out.error_message = "unintelligible_audio", "Transcription produced no text"
    return out

