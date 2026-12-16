"""Thin async Supabase client over PostgREST and Storage REST (httpx). Service-role key stays server-side."""
import logging

import httpx

from app.config import Settings
from app.errors import UpstreamError

log = logging.getLogger(__name__)


class SupabaseClient:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.bucket = settings.supabase_bucket
        key = settings.server_key
        headers = {"apikey": key}
        if not key.startswith("sb_secret_"):
            # Legacy service_role keys are JWTs and go in Authorization too.
            # New sb_secret_ keys are not JWTs and must only be sent as apikey.
            headers["Authorization"] = f"Bearer {key}"
        self.http = httpx.AsyncClient(
            base_url=settings.supabase_url,
            headers=headers,
            timeout=httpx.Timeout(30.0, connect=10.0),
            transport=transport,
        )

    async def aclose(self) -> None:
        await self.http.aclose()

    async def request(self, method: str, url: str, **kwargs) -> httpx.Response:
        try:
            resp = await self.http.request(method, url, **kwargs)
        except httpx.HTTPError as exc:
            log.error("Supabase request failed: %s", type(exc).__name__)
            raise UpstreamError("Database or storage unreachable") from exc
        if resp.status_code >= 400:
            # Log status and path only; response bodies may contain row data.
            log.error("Supabase %s %s -> %s", method, url.split("?")[0], resp.status_code)
            raise UpstreamError(f"Supabase request failed ({resp.status_code})")
        return resp

