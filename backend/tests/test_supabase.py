"""Supabase adapters against a mocked HTTP transport, plus an opt-in live connectivity test."""
import os
from uuid import uuid4

import httpx
import pytest

from app.config import Settings
from app.errors import UpstreamError
from app.services.repository import SupabaseRepository
from app.services.storage import SupabaseStorage, build_path, safe_filename
from app.services.supabase import SupabaseClient


def make_client(handler) -> SupabaseClient:
    s = Settings(_env_file=None, supabase_url="https://x.supabase.co", supabase_service_role_key="srk")
    return SupabaseClient(s, transport=httpx.MockTransport(handler))


async def test_ping_sends_service_key_and_succeeds():
    seen = {}

    def handler(req: httpx.Request):
        seen["auth"] = req.headers["authorization"]
        seen["path"] = req.url.path
        return httpx.Response(200, json=[])

    await SupabaseRepository(make_client(handler)).ping()
    assert seen == {"auth": "Bearer srk", "path": "/rest/v1/homes"}


async def test_database_error_maps_to_upstream_error():
    repo = SupabaseRepository(make_client(lambda r: httpx.Response(500, json={"message": "secret row"})))
    with pytest.raises(UpstreamError) as e:
        await repo.ping()
    assert "secret row" not in e.value.message


async def test_unreachable_database_maps_to_upstream_error():
    def handler(req):
        raise httpx.ConnectError("boom")

    with pytest.raises(UpstreamError):
        await SupabaseRepository(make_client(handler)).ping()


async def test_get_home_missing_returns_none():
    repo = SupabaseRepository(make_client(lambda r: httpx.Response(200, json=[])))
    assert await repo.get_home(uuid4()) is None


async def test_storage_upload_targets_private_bucket_path():
    seen = {}

    def handler(req: httpx.Request):
        seen["method"], seen["path"] = req.method, req.url.path
        return httpx.Response(200, json={})

    home, asset = uuid4(), uuid4()
    await SupabaseStorage(make_client(handler)).upload(build_path(home, asset, "a b.jpg"), b"x", "image/jpeg")
    assert seen["method"] == "POST"
    assert seen["path"] == f"/storage/v1/object/site-visits/{home}/{asset}/a_b.jpg"


async def test_signed_url():
    storage = SupabaseStorage(make_client(lambda r: httpx.Response(200, json={"signedURL": "/object/sign/b/p?token=t"})))
    assert (await storage.signed_url("p")).endswith("/storage/v1/object/sign/b/p?token=t")


def test_safe_filename():
    assert safe_filename("../../x/y.jpg") == "y.jpg"
    assert safe_filename("") == "file"
    assert safe_filename("..\\evil.png") == "evil.png"



def test_secret_key_sent_as_apikey_only():
    c = SupabaseClient(Settings(_env_file=None, supabase_url="https://x.supabase.co", supabase_secret_key="sb_secret_abc"))
    assert c.http.headers["apikey"] == "sb_secret_abc"
    assert "authorization" not in c.http.headers


def test_legacy_key_sent_as_apikey_and_bearer():
    c = SupabaseClient(Settings(_env_file=None, supabase_url="https://x.supabase.co", supabase_service_role_key="eyJ.legacy.jwt"))
    assert c.http.headers["apikey"] == "eyJ.legacy.jwt"
    assert c.http.headers["authorization"] == "Bearer eyJ.legacy.jwt"


def test_secret_key_preferred_and_publishable_rejected():
    s = Settings(_env_file=None, api_key="s", supabase_url="https://x", supabase_secret_key="sb_secret_a", supabase_service_role_key="old")
    assert s.server_key == "sb_secret_a" and s.config_errors() == []
    bad = Settings(_env_file=None, api_key="s", supabase_url="https://x", supabase_secret_key="sb_publishable_zzz")
    assert any("publishable" in e for e in bad.config_errors())
    assert any("SUPABASE_SECRET_KEY" in e for e in Settings(_env_file=None, api_key="s", supabase_url="https://x").config_errors())
