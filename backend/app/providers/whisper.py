"""Whisper speech-to-text adapter (OpenAI audio API). Separate from the vision provider."""
import asyncio
import logging

import httpx

from app.config import Settings
from app.providers.base import ProviderError, Transcript, TranscriptSegment

log = logging.getLogger(__name__)
_RETRYABLE = {408, 429, 500, 502, 503, 504}


class WhisperProvider:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        if not settings.openai_api_key:
            raise ProviderError("unavailable", "OPENAI_API_KEY is not configured")
        self.model = settings.whisper_model
        self.max_retries = settings.ai_max_retries
        self.http = httpx.AsyncClient(
            base_url="https://api.openai.com",
            headers={"Authorization": f"Bearer {settings.openai_api_key}"},
            timeout=httpx.Timeout(settings.ai_timeout_seconds * 2, connect=10.0),
            transport=transport,
        )

    async def aclose(self) -> None:
        await self.http.aclose()

    async def transcribe(self, audio: bytes, mime_type: str, filename: str) -> Transcript:
        last: ProviderError | None = None
        for attempt in range(self.max_retries + 1):
            try:
                return await self._once(audio, mime_type, filename)
            except ProviderError as exc:
                last = exc
                if exc.kind in ("auth", "bad_request") or attempt >= self.max_retries:
                    break
                await asyncio.sleep(1.0 * (attempt + 1))
        assert last is not None
        raise last

    async def _once(self, audio: bytes, mime_type: str, filename: str) -> Transcript:
        try:
            resp = await self.http.post(
                "/v1/audio/transcriptions",
                data={"model": self.model, "response_format": "verbose_json", "temperature": "0"},
                files={"file": (filename, audio, mime_type)},
            )
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", "Transcription timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("upstream", f"Transcription unreachable ({type(exc).__name__})") from exc
        if resp.status_code in (401, 403):
            raise ProviderError("auth", f"Transcription rejected credentials ({resp.status_code})")
        if resp.status_code in _RETRYABLE:
            raise ProviderError("rate_limited" if resp.status_code == 429 else "upstream", f"Transcription error ({resp.status_code})")
        if resp.status_code != 200:
            raise ProviderError("bad_request", f"Transcription rejected request ({resp.status_code})")
        try:
            body = resp.json()
            segments = [
                TranscriptSegment(float(s["start"]), float(s["end"]), str(s["text"]).strip())
                for s in body.get("segments", [])
            ]
            return Transcript(text=str(body["text"]).strip(), segments=segments, language=body.get("language") or None)
        except (ValueError, KeyError, TypeError) as exc:
            raise ProviderError("invalid_output", "Unexpected transcription response") from exc
