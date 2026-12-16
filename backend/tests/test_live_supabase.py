"""Live tests against the real Supabase project. Skipped unless backend/.env holds valid credentials.

Everything created here is deleted at the end. Only synthetic data is used.
"""
from uuid import UUID, uuid4

import httpx
import pytest

from app.config import Settings
from app.errors import UpstreamError
from app.services.repository import SupabaseRepository
from app.services.storage import SupabaseStorage, build_path
from app.services.supabase import SupabaseClient

_settings = Settings()
pytestmark = pytest.mark.skipif(
    bool(_settings.supabase_url == "" or not _settings.server_key or _settings.server_key.startswith("sb_publishable_")),
    reason="live Supabase credentials not set in backend/.env",
)

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
async def live():
    client = SupabaseClient(_settings)
    try:
        yield client, SupabaseRepository(client), SupabaseStorage(client)
    finally:
        await client.aclose()


async def test_connectivity(live):
    _, repo, _ = live
    await repo.ping()


async def test_database_crud(live):
    client, repo, _ = live
    home = await repo.create_home("pytest-live", {"synthetic": True})
    home_id = UUID(home["id"])
    try:
        assert (await repo.get_home(home_id))["label"] == "pytest-live"
        asset_id = uuid4()
        await repo.create_asset(
            {
                "id": str(asset_id),
                "home_id": str(home_id),
                "kind": "text",
                "storage_path": build_path(home_id, asset_id, "notes.txt"),
                "mime_type": "text/plain",
                "metadata": {},
            }
        )
        assert len(await repo.list_assets(home_id)) == 1
        run = await repo.create_run(home_id, "test")
        assert (await repo.active_run_for_home(home_id))["id"] == run["id"]
        # Second active run for the same home must be rejected by the unique index.
        with pytest.raises(UpstreamError):
            await repo.create_run(home_id, "test")
        done = await repo.update_run(UUID(run["id"]), {"status": "completed"})
        assert done["status"] == "completed"
        assert await repo.active_run_for_home(home_id) is None
        await repo.save_survey(UUID(run["id"]), home_id, "test", {"fields": []})
        assert (await repo.get_latest_survey(home_id))["result"] == {"fields": []}
    finally:
        # Cascades to assets, runs and surveys.
        await client.request("DELETE", "/rest/v1/homes", params={"id": f"eq.{home_id}"})
    assert await repo.get_home(home_id) is None


async def test_private_bucket_upload_download_sign_delete(live):
    client, _, storage = live
    # Bucket exists and is private.
    info = (await client.request("GET", f"/storage/v1/bucket/{client.bucket}")).json()
    assert info["public"] is False

    path = build_path(uuid4(), uuid4(), "probe.png")
    await storage.upload(path, PNG, "image/png")
    try:
        assert await storage.download(path) == PNG
        # Anonymous access to the public URL form must fail (bucket is private).
        async with httpx.AsyncClient() as anon:
            r = await anon.get(f"{_settings.supabase_url}/storage/v1/object/public/{client.bucket}/{path}")
            assert r.status_code in (400, 401, 403, 404)
        # Signed URL works without credentials.
        url = await storage.signed_url(path, 60)
        async with httpx.AsyncClient() as anon:
            r = await anon.get(url)
            assert r.status_code == 200 and r.content == PNG
    finally:
        await storage.delete(path)
    with pytest.raises(UpstreamError):
        await storage.download(path)
