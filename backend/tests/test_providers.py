"""Claude and Whisper adapters against mocked HTTP."""
import json

import httpx
import pytest

from app.config import Settings
from app.models.contracts import ImageExtraction
from app.providers.base import ImagePart, ProviderError
from app.providers.multimodal import ClaudeProvider
from app.providers.whisper import WhisperProvider

GOOD = {
    "image_type": "meter",
    "image_quality": "good",
    "observations": [{"statement": "Meter reads 1234", "quote": "1234"}],
}


def tool_response(payload, usage=(11, 7)):
    return httpx.Response(
        200,
        json={
            "content": [{"type": "text", "text": json.dumps(payload)}],
            "usage": {"input_tokens": usage[0], "output_tokens": usage[1]},
        },
    )


def settings(**kw):
    return Settings(_env_file=None, anthropic_api_key="sk-ant-test", openai_api_key="sk-test", ai_max_retries=1, **kw)


def provider(handler, **kw):
    return ClaudeProvider(settings(**kw), transport=httpx.MockTransport(handler))


async def call(p):
    return await p.extract_structured(
        system="s", user_text="u", images=[ImagePart(b"\xff\xd8\xff", "image/jpeg")], response_model=ImageExtraction
    )


async def test_claude_request_shape_and_parse():
    seen = {}

    def handler(req: httpx.Request):
        seen["headers"], seen["body"] = req.headers, json.loads(req.content)
        return tool_response(GOOD)

    res = await call(provider(handler))
    assert res.value.image_type == "meter"
    assert res.usage.input_tokens == 11 and res.usage.attempts == 1
    assert seen["headers"]["x-api-key"] == "sk-ant-test"
    fmt = seen["body"]["output_config"]["format"]
    assert fmt["type"] == "json_schema" and fmt["schema"]["additionalProperties"] is False
    assert "maxLength" not in json.dumps(fmt["schema"]) and "tools" not in seen["body"]
    assert seen["body"]["messages"][0]["content"][0]["type"] == "image"


@pytest.mark.parametrize("status", [429, 529, 500])
async def test_retry_once_on_transient_status(status, monkeypatch):
    monkeypatch.setattr("asyncio.sleep", lambda s: _noop())
    calls = []

    def handler(req):
        calls.append(1)
        return httpx.Response(status) if len(calls) == 1 else tool_response(GOOD)

    res = await call(provider(handler))
    assert len(calls) == 2 and res.usage.attempts == 2


async def _noop():
    return None


async def test_invalid_output_retries_then_raises(monkeypatch):
    monkeypatch.setattr("asyncio.sleep", lambda s: _noop())
    calls = []

    def handler(req):
        calls.append(1)
        return tool_response({"image_type": "x", "image_quality": "excellent"})  # invalid enum

    with pytest.raises(ProviderError) as e:
        await call(provider(handler))
    assert e.value.kind == "invalid_output" and len(calls) == 2  # bounded: 1 try + 1 retry


async def test_auth_error_not_retried():
    calls = []

    def handler(req):
        calls.append(1)
        return httpx.Response(401, json={"error": "secret detail"})

    with pytest.raises(ProviderError) as e:
        await call(provider(handler))
    assert e.value.kind == "auth" and len(calls) == 1
    assert "secret detail" not in str(e.value)


async def test_timeout_maps_to_provider_error(monkeypatch):
    monkeypatch.setattr("asyncio.sleep", lambda s: _noop())

    def handler(req):
        raise httpx.ReadTimeout("slow")

    with pytest.raises(ProviderError) as e:
        await call(provider(handler))
    assert e.value.kind == "timeout"


def test_missing_key_is_unavailable():
    with pytest.raises(ProviderError):
        ClaudeProvider(Settings(_env_file=None, anthropic_api_key=""))


async def test_whisper_parses_segments():
    def handler(req):
        assert req.headers["authorization"] == "Bearer sk-test"
        return httpx.Response(200, json={"text": " hello ", "segments": [{"start": 0, "end": 1.2, "text": " hello "}]})

    w = WhisperProvider(settings(), transport=httpx.MockTransport(handler))
    t = await w.transcribe(b"abc", "audio/mpeg", "m.mp3")
    assert t.text == "hello" and t.segments[0].end == 1.2


async def test_whisper_failure_raises_provider_error(monkeypatch):
    monkeypatch.setattr("asyncio.sleep", lambda s: _noop())
    w = WhisperProvider(settings(), transport=httpx.MockTransport(lambda r: httpx.Response(503)))
    with pytest.raises(ProviderError) as e:
        await w.transcribe(b"abc", "audio/mpeg", "m.mp3")
    assert e.value.kind == "upstream"

