from uuid import uuid4

from tests.conftest import HEADERS, JPEG, PNG


async def make_home(client) -> str:
    r = await client.post("/api/homes", json={"label": "Home A"}, headers=HEADERS)
    assert r.status_code == 201
    return r.json()["id"]


async def test_health_is_public(client):
    r = await client.get("/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


async def test_ready_checks_database(client):
    assert (await client.get("/health/ready")).json()["database"] == "ok"


async def test_api_requires_key(client):
    assert (await client.get("/api/survey-schema")).status_code == 401
    r = await client.get("/api/survey-schema", headers={"X-API-Key": "wrong"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthorized"


async def test_survey_schema_contract(client):
    body = (await client.get("/api/survey-schema", headers=HEADERS)).json()
    assert body["version"] and isinstance(body["fields"], list) and body["categories"]


async def test_create_home_contract(client):
    r = await client.post("/api/homes", json={"label": "Home A", "metadata": {"k": 1}}, headers=HEADERS)
    assert r.status_code == 201
    assert set(r.json()) == {"id", "label", "created_at", "metadata"}


async def test_create_home_validation(client):
    r = await client.post("/api/homes", json={"label": ""}, headers=HEADERS)
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error"


async def test_upload_images_and_notes(client, storage):
    home_id = await make_home(client)
    r = await client.post(
        f"/api/homes/{home_id}/assets",
        files=[("files", ("roof.jpg", JPEG, "image/jpeg")), ("files", ("meter.png", PNG, "image/png"))],
        data={"notes": "Fuse is 63A"},
        headers=HEADERS,
    )
    assert r.status_code == 201
    assets = r.json()["assets"]
    assert [a["kind"] for a in assets] == ["image", "image", "text"]
    for a in assets:
        assert a["storage_path"].startswith(f"{home_id}/{a['id']}/")
        assert a["storage_path"] in storage.objects


async def test_upload_unknown_home(client):
    r = await client.post(f"/api/homes/{uuid4()}/assets", data={"notes": "x"}, headers=HEADERS)
    assert r.status_code == 404


async def test_upload_requires_input(client):
    home_id = await make_home(client)
    r = await client.post(f"/api/homes/{home_id}/assets", data={"notes": "   "}, headers=HEADERS)
    assert r.status_code == 422 and r.json()["error"]["code"] == "no_input"


async def test_upload_rejects_bad_type_content_and_size(client, storage):
    home_id = await make_home(client)
    url = f"/api/homes/{home_id}/assets"
    r = await client.post(url, files=[("files", ("a.exe", b"MZ", "application/x-msdownload"))], headers=HEADERS)
    assert r.json()["error"]["code"] == "unsupported_media_type"
    r = await client.post(url, files=[("files", ("a.jpg", b"not a jpeg", "image/jpeg"))], headers=HEADERS)
    assert r.json()["error"]["code"] == "content_mismatch"
    r = await client.post(url, files=[("files", ("a.jpg", JPEG + b"0" * 2000, "image/jpeg"))], headers=HEADERS)
    assert r.status_code == 413
    r = await client.post(url, files=[("files", ("a.jpg", b"", "image/jpeg"))], headers=HEADERS)
    assert r.json()["error"]["code"] == "empty_file"
    assert storage.objects == {}


async def test_upload_too_many_files(client):
    home_id = await make_home(client)
    files = [("files", (f"{i}.jpg", JPEG, "image/jpeg")) for i in range(4)]
    r = await client.post(f"/api/homes/{home_id}/assets", files=files, headers=HEADERS)
    assert r.json()["error"]["code"] == "too_many_files"


async def test_failed_upload_rolls_back(client, repo, storage):
    home_id = await make_home(client)
    repo.fail_asset_after = 1
    r = await client.post(
        f"/api/homes/{home_id}/assets",
        files=[("files", ("a.jpg", JPEG, "image/jpeg")), ("files", ("b.jpg", JPEG, "image/jpeg"))],
        headers=HEADERS,
    )
    assert r.status_code == 500 and r.json()["error"]["code"] == "internal_error"
    assert repo.assets == {} and storage.objects == {}


async def test_path_traversal_filename_is_sanitised(client, storage):
    home_id = await make_home(client)
    r = await client.post(
        f"/api/homes/{home_id}/assets",
        files=[("files", ("../../etc/pa ss.jpg", JPEG, "image/jpeg"))],
        headers=HEADERS,
    )
    path = r.json()["assets"][0]["storage_path"]
    assert ".." not in path and path.endswith("/pa_ss.jpg")


async def test_invalid_home_id_uuid(client):
    r = await client.post("/api/homes/not-a-uuid/assets", data={"notes": "x"}, headers=HEADERS)
    assert r.status_code == 422
