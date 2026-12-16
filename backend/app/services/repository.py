"""Persistence for homes, assets, runs and surveys via Supabase PostgREST."""
from typing import Any, Protocol
from uuid import UUID

from app.services.supabase import SupabaseClient


class Repository(Protocol):
    async def ping(self) -> None: ...
    async def create_home(self, label: str, metadata: dict) -> dict: ...
    async def get_home(self, home_id: UUID) -> dict | None: ...
    async def create_asset(self, row: dict) -> dict: ...
    async def list_assets(self, home_id: UUID) -> list[dict]: ...
    async def delete_asset(self, asset_id: UUID) -> None: ...
    async def create_run(self, home_id: UUID, schema_version: str) -> dict: ...
    async def get_run(self, run_id: UUID) -> dict | None: ...
    async def update_run(self, run_id: UUID, patch: dict) -> dict: ...
    async def active_run_for_home(self, home_id: UUID) -> dict | None: ...
    async def fail_stale_runs(self) -> int: ...
    async def list_homes(self, limit: int = 100) -> list[dict]: ...
    async def update_home_metadata(self, home_id: UUID, metadata: dict) -> dict: ...
    async def update_asset(self, asset_id: UUID, patch: dict) -> dict: ...
    async def latest_run_for_home(self, home_id: UUID) -> dict | None: ...
    async def latest_surveys_for_homes(self, home_ids: list[str]) -> dict[str, dict]: ...
    async def latest_runs_for_homes(self, home_ids: list[str]) -> dict[str, dict]: ...
    async def get_asset(self, asset_id: UUID) -> dict | None: ...
    async def get_survey_by_run(self, run_id: UUID) -> dict | None: ...
    async def save_evaluation(self, run_id: UUID, metrics: dict, details: dict) -> dict: ...
    async def get_evaluation(self, run_id: UUID) -> dict | None: ...
    async def save_survey(self, run_id: UUID, home_id: UUID, schema_version: str, result: dict) -> dict: ...
    async def get_latest_survey(self, home_id: UUID) -> dict | None: ...


_RETURN = {"Prefer": "return=representation"}


class SupabaseRepository:
    def __init__(self, client: SupabaseClient):
        self.c = client

    async def _insert(self, table: str, row: dict) -> dict:
        r = await self.c.request("POST", f"/rest/v1/{table}", json=row, headers=_RETURN)
        return r.json()[0]

    async def _select(self, table: str, params: dict[str, Any]) -> list[dict]:
        r = await self.c.request("GET", f"/rest/v1/{table}", params=params)
        return r.json()

    async def ping(self) -> None:
        await self._select("homes", {"select": "id", "limit": "1"})

    async def create_home(self, label: str, metadata: dict) -> dict:
        return await self._insert("homes", {"label": label, "metadata": metadata})

    async def get_home(self, home_id: UUID) -> dict | None:
        rows = await self._select("homes", {"id": f"eq.{home_id}", "limit": "1"})
        return rows[0] if rows else None

    async def create_asset(self, row: dict) -> dict:
        return await self._insert("assets", row)

    async def list_assets(self, home_id: UUID) -> list[dict]:
        return await self._select("assets", {"home_id": f"eq.{home_id}", "order": "created_at.asc"})

    async def delete_asset(self, asset_id: UUID) -> None:
        await self.c.request("DELETE", "/rest/v1/assets", params={"id": f"eq.{asset_id}"})

    async def create_run(self, home_id: UUID, schema_version: str) -> dict:
        return await self._insert(
            "pipeline_runs", {"home_id": str(home_id), "schema_version": schema_version, "status": "queued"}
        )

    async def get_run(self, run_id: UUID) -> dict | None:
        rows = await self._select("pipeline_runs", {"id": f"eq.{run_id}", "limit": "1"})
        return rows[0] if rows else None

    async def update_run(self, run_id: UUID, patch: dict) -> dict:
        r = await self.c.request(
            "PATCH", "/rest/v1/pipeline_runs", params={"id": f"eq.{run_id}"}, json=patch, headers=_RETURN
        )
        return r.json()[0]

    async def active_run_for_home(self, home_id: UUID) -> dict | None:
        rows = await self._select(
            "pipeline_runs",
            {"home_id": f"eq.{home_id}", "status": "in.(queued,running)", "order": "created_at.desc", "limit": "1"},
        )
        return rows[0] if rows else None

    async def save_survey(self, run_id: UUID, home_id: UUID, schema_version: str, result: dict) -> dict:
        """Upsert by run_id so reconciliation can be repeated for the same run."""
        r = await self.c.request(
            "POST",
            "/rest/v1/surveys",
            params={"on_conflict": "run_id"},
            json={"run_id": str(run_id), "home_id": str(home_id), "schema_version": schema_version, "result": result},
            headers={"Prefer": "return=representation,resolution=merge-duplicates"},
        )
        return r.json()[0]

    async def get_latest_survey(self, home_id: UUID) -> dict | None:
        rows = await self._select(
            "surveys", {"home_id": f"eq.{home_id}", "order": "created_at.desc", "limit": "1"}
        )
        return rows[0] if rows else None

    async def fail_stale_runs(self) -> int:
        """Restart recovery: in-process runs do not survive a restart, so mark them failed."""
        r = await self.c.request(
            "PATCH",
            "/rest/v1/pipeline_runs",
            params={"status": "in.(queued,running)"},
            json={
                "status": "failed",
                "stage": "failed",
                "errors": [{"code": "server_restarted", "message": "Server restarted while the run was active"}],
            },
            headers=_RETURN,
        )
        return len(r.json())

    async def list_homes(self, limit: int = 100) -> list[dict]:
        return await self._select("homes", {"order": "created_at.desc", "limit": str(limit)})

    async def get_asset(self, asset_id: UUID) -> dict | None:
        rows = await self._select("assets", {"id": f"eq.{asset_id}", "limit": "1"})
        return rows[0] if rows else None

    async def get_survey_by_run(self, run_id: UUID) -> dict | None:
        rows = await self._select("surveys", {"run_id": f"eq.{run_id}", "limit": "1"})
        return rows[0] if rows else None

    async def save_evaluation(self, run_id: UUID, metrics: dict, details: dict) -> dict:
        return await self._insert("evaluations", {"run_id": str(run_id), "metrics": metrics, "details": details})

    async def get_evaluation(self, run_id: UUID) -> dict | None:
        rows = await self._select("evaluations", {"run_id": f"eq.{run_id}", "order": "created_at.desc", "limit": "1"})
        return rows[0] if rows else None

    async def update_home_metadata(self, home_id: UUID, metadata: dict) -> dict:
        r = await self.c.request(
            "PATCH", "/rest/v1/homes", params={"id": f"eq.{home_id}"}, json={"metadata": metadata}, headers=_RETURN
        )
        return r.json()[0]

    async def update_asset(self, asset_id: UUID, patch: dict) -> dict:
        r = await self.c.request(
            "PATCH", "/rest/v1/assets", params={"id": f"eq.{asset_id}"}, json=patch, headers=_RETURN
        )
        return r.json()[0]

    async def _latest_per_home(self, table: str, select: str, home_ids: list[str]) -> dict[str, dict]:
        if not home_ids:
            return {}
        rows = await self._select(table, {"select": select, "home_id": f"in.({','.join(home_ids)})", "order": "created_at.desc"})
        out: dict[str, dict] = {}
        for r in rows:  # newest first, keep the first row per home
            out.setdefault(r["home_id"], r)
        return out

    async def latest_surveys_for_homes(self, home_ids: list[str]) -> dict[str, dict]:
        return await self._latest_per_home("surveys", "home_id,result,created_at", home_ids)

    async def latest_runs_for_homes(self, home_ids: list[str]) -> dict[str, dict]:
        return await self._latest_per_home("pipeline_runs", "id,home_id,status,stage,created_at", home_ids)

    async def latest_run_for_home(self, home_id: UUID) -> dict | None:
        rows = await self._select("pipeline_runs", {"home_id": f"eq.{home_id}", "order": "created_at.desc", "limit": "1"})
        return rows[0] if rows else None

