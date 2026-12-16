"""Private Supabase Storage. Paths: {home_id}/{asset_id}/{filename}."""
import re
from typing import Protocol
from urllib.parse import quote
from uuid import UUID

from app.services.supabase import SupabaseClient


class Storage(Protocol):
    async def upload(self, path: str, data: bytes, content_type: str) -> None: ...
    async def download(self, path: str) -> bytes: ...
    async def delete(self, path: str) -> None: ...
    async def signed_url(self, path: str, expires_in: int = 300) -> str: ...


def build_path(home_id: UUID, asset_id: UUID, filename: str) -> str:
    return f"{home_id}/{asset_id}/{safe_filename(filename)}"


def safe_filename(name: str) -> str:
    """Strip directories and unsafe characters; never trust client-supplied names."""
    name = name.replace("\\", "/").rsplit("/", 1)[-1]
    name = re.sub(r"[^A-Za-z0-9._-]", "_", name).lstrip(".")
    return name[:100] or "file"


class SupabaseStorage:
    def __init__(self, client: SupabaseClient):
        self.c = client

    def _obj(self, path: str) -> str:
        return f"/storage/v1/object/{self.c.bucket}/{quote(path)}"

    async def upload(self, path: str, data: bytes, content_type: str) -> None:
        await self.c.request(
            "POST", self._obj(path), content=data, headers={"Content-Type": content_type, "x-upsert": "false"}
        )

    async def download(self, path: str) -> bytes:
        return (await self.c.request("GET", self._obj(path))).content

    async def delete(self, path: str) -> None:
        await self.c.request("DELETE", self._obj(path))

    async def signed_url(self, path: str, expires_in: int = 300) -> str:
        r = await self.c.request(
            "POST", f"/storage/v1/object/sign/{self.c.bucket}/{quote(path)}", json={"expiresIn": expires_in}
        )
        return f"{self.c.http.base_url}/storage/v1{r.json()['signedURL']}"
