from datetime import datetime, timezone
from uuid import UUID, uuid4

import httpx
import pytest

from app.config import Settings
from app.main import create_app

API_KEY = "test-key"
HEADERS = {"X-API-Key": API_KEY}
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


class FakeRepo:
    def __init__(self):
        self.homes: dict[str, dict] = {}
        self.assets: dict[str, dict] = {}
        self.fail_asset_after: int | None = None

    async def ping(self):
        pass

    async def create_home(self, label, metadata):
        row = {"id": str(uuid4()), "label": label, "metadata": metadata, "created_at": now()}
        self.homes[row["id"]] = row
        return row

    async def get_home(self, home_id: UUID):
        return self.homes.get(str(home_id))

    async def create_asset(self, row):
        if self.fail_asset_after is not None and len(self.assets) >= self.fail_asset_after:
            raise RuntimeError("db down")
        row = {**row, "created_at": now()}
        self.assets[row["id"]] = row
        return row

    async def list_assets(self, home_id):
        return [a for a in self.assets.values() if a["home_id"] == str(home_id)]

    async def delete_asset(self, asset_id):
        self.assets.pop(str(asset_id), None)

    # --- runs / surveys ---
    @property
    def runs(self) -> dict:
        if not hasattr(self, "_runs"):
            self._runs: dict[str, dict] = {}
        return self._runs

    async def create_run(self, home_id, schema_version):
        row = {
            "id": str(uuid4()), "home_id": str(home_id), "schema_version": schema_version, "status": "queued",
            "stage": None, "observations": [], "errors": [], "metrics": {}, "created_at": now(), "completed_at": None,
        }
        self.runs[row["id"]] = row
        return dict(row)

    async def get_run(self, run_id):
        r = self.runs.get(str(run_id))
        return dict(r) if r else None

    async def update_run(self, run_id, patch):
        self.runs[str(run_id)].update(patch)
        return dict(self.runs[str(run_id)])

    async def active_run_for_home(self, home_id):
        for r in self.runs.values():
            if r["home_id"] == str(home_id) and r["status"] in ("queued", "running"):
                return dict(r)
        return None

    @property
    def surveys(self) -> dict:
        if not hasattr(self, "_surveys"):
            self._surveys: dict[str, dict] = {}
        return self._surveys

    async def save_survey(self, run_id, home_id, schema_version, result):
        row = {"id": str(uuid4()), "run_id": str(run_id), "home_id": str(home_id), "schema_version": schema_version,
               "result": result, "created_at": now()}
        self.surveys[str(run_id)] = row
        return row

    async def get_latest_survey(self, home_id):
        rows = [s for s in self.surveys.values() if s["home_id"] == str(home_id)]
        return rows[-1] if rows else None

    async def get_survey_by_run(self, run_id):
        return self.surveys.get(str(run_id))

    async def list_homes(self, limit=100):
        return list(self.homes.values())

    async def update_home_metadata(self, home_id, metadata):
        self.homes[str(home_id)]["metadata"] = metadata
        return self.homes[str(home_id)]

    async def update_asset(self, asset_id, patch):
        self.assets[str(asset_id)].update(patch)
        return self.assets[str(asset_id)]

    async def latest_run_for_home(self, home_id):
        rows = [r for r in self.runs.values() if r["home_id"] == str(home_id)]
        return dict(rows[-1]) if rows else None

    async def latest_surveys_for_homes(self, home_ids):
        out = {}
        for s in self.surveys.values():
            if s["home_id"] in home_ids:
                out[s["home_id"]] = s
        return out

    async def latest_runs_for_homes(self, home_ids):
        out = {}
        for r in self.runs.values():
            if r["home_id"] in home_ids:
                out[r["home_id"]] = dict(r)
        return out

    async def get_asset(self, asset_id):
        return self.assets.get(str(asset_id))

    async def save_evaluation(self, run_id, metrics, details):
        self._evals = getattr(self, "_evals", {})
        self._evals[str(run_id)] = {"metrics": metrics, "details": details}
        return self._evals[str(run_id)]

    async def get_evaluation(self, run_id):
        return getattr(self, "_evals", {}).get(str(run_id))

    async def fail_stale_runs(self):
        return 0


class FakeStorage:
    def __init__(self):
        self.objects: dict[str, bytes] = {}

    async def upload(self, path, data, content_type):
        self.objects[path] = data

    async def download(self, path):
        return self.objects[path]

    async def delete(self, path):
        self.objects.pop(path, None)

    async def signed_url(self, path, expires_in=300):
        return f"https://signed.example/{path}"


@pytest.fixture
def settings():
    return Settings(
        _env_file=None,
        api_key=API_KEY,
        supabase_url="https://x.supabase.co",
        supabase_service_role_key="srk",
        max_upload_bytes=1024,
        max_assets_per_request=3,
    )


@pytest.fixture
def repo():
    return FakeRepo()


@pytest.fixture
def storage():
    return FakeStorage()


@pytest.fixture
async def client(settings, repo, storage):
    app = create_app(settings, repo=repo, storage=storage)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test") as c:
        yield c


