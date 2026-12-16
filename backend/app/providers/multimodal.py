"""Anthropic Claude adapter: vision + schema-constrained JSON output (`output_config.format`)."""
import asyncio
import base64
import json
import logging
import time

import httpx
from pydantic import BaseModel, ValidationError

from app.config import Settings
from app.providers.base import ImagePart, ProviderError, StructuredResult, T, Usage

log = logging.getLogger(__name__)

API_URL = "https://api.anthropic.com"
API_VERSION = "2023-06-01"
_UNSUPPORTED = {"minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "maxItems", "title"}


def strict_schema(model: type[BaseModel]) -> dict:
    """Pydantic schema reduced to what Claude structured outputs accept.

    Unsupported constraints are dropped from the wire schema only; the Pydantic model still enforces
    them when the response is validated.
    """

    def walk(node):
        if isinstance(node, dict):
            out = {k: walk(v) for k, v in node.items() if k not in _UNSUPPORTED or not isinstance(v, (int, float, str))}
            if out.get("type") == "object" or "properties" in out:
                out["additionalProperties"] = False
            if out.get("type") == "array" and out.get("minItems", 0) > 1:
                out["minItems"] = 1
            return out
        if isinstance(node, list):
            return [walk(v) for v in node]
        return node

    return walk(model.model_json_schema())
_RETRYABLE_STATUS = {408, 409, 429, 500, 502, 503, 504, 529}
_MAX_BACKOFF_S = 8.0


class ClaudeProvider:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        if not settings.anthropic_api_key:
            raise ProviderError("unavailable", "ANTHROPIC_API_KEY is not configured")
        self.model = settings.ai_model
        self.max_retries = settings.ai_max_retries
        self.max_tokens = settings.ai_max_output_tokens
        self.http = httpx.AsyncClient(
            base_url=API_URL,
            headers={"x-api-key": settings.anthropic_api_key, "anthropic-version": API_VERSION},
            timeout=httpx.Timeout(settings.ai_timeout_seconds, connect=10.0),
            transport=transport,
        )

    async def aclose(self) -> None:
        await self.http.aclose()

    async def extract_structured(
        self, *, system: str, user_text: str, images: list[ImagePart], response_model: type[T],
        max_tokens: int | None = None,
    ) -> StructuredResult:
        content: list[dict] = [
            {
                "type": "image",
                "source": {"type": "base64", "media_type": img.mime_type, "data": base64.b64encode(img.data).decode()},
            }
            for img in images
        ]
        content.append({"type": "text", "text": user_text})
        messages: list[dict] = [{"role": "user", "content": content}]
        body = {
            "model": self.model,
            "max_tokens": max_tokens or self.max_tokens,
            "system": system,
            "messages": messages,
            "output_config": {"format": {"type": "json_schema", "schema": strict_schema(response_model)}},
        }
        usage = Usage(attempts=0)
        started = time.monotonic()
        last: ProviderError | None = None
        for attempt in range(self.max_retries + 1):
            usage.attempts = attempt + 1
            try:
                data = await self._post(body)
                usage.input_tokens += data.get("usage", {}).get("input_tokens", 0)
                usage.output_tokens += data.get("usage", {}).get("output_tokens", 0)
                value = self._parse(data, response_model)
                usage.seconds = time.monotonic() - started
                return StructuredResult(value=value, usage=usage)
            except ProviderError as exc:
                last = exc
                if exc.kind in ("auth", "bad_request") or attempt >= self.max_retries:
                    break
                log.warning("provider retry kind=%s attempt=%d", exc.kind, attempt + 1)
                await asyncio.sleep(min(_MAX_BACKOFF_S, 1.0 * (attempt + 1)))
        usage.seconds = time.monotonic() - started
        assert last is not None
        raise last

    async def _post(self, body: dict) -> dict:
        try:
            resp = await self.http.post("/v1/messages", json=body)
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout", "Provider request timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("upstream", f"Provider unreachable ({type(exc).__name__})") from exc
        if resp.status_code == 200:
            try:
                return resp.json()
            except ValueError as exc:
                raise ProviderError("invalid_output", "Provider returned non-JSON body") from exc
        # Never log the response body: it may echo household content.
        if resp.status_code in (401, 403):
            raise ProviderError("auth", f"Provider rejected credentials ({resp.status_code})")
        if resp.status_code == 429:
            raise ProviderError("rate_limited", "Provider rate limit")
        if resp.status_code in _RETRYABLE_STATUS:
            raise ProviderError("upstream", f"Provider error ({resp.status_code})")
        raise ProviderError("bad_request", f"Provider rejected request ({resp.status_code})")

    @staticmethod
    def _parse(data: dict, response_model: type[T]) -> T:
        if data.get("stop_reason") == "refusal":
            raise ProviderError("invalid_output", "Model refused the request")
        text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text").strip()
        if not text:
            raise ProviderError("invalid_output", "No structured result in provider response")
        try:
            return response_model.model_validate_json(text)
        except ValidationError as exc:
            raise ProviderError("invalid_output", f"Output failed validation ({exc.error_count()} errors)") from exc


