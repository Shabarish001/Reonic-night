"""Smoke test 3: full HTTP API -> real Supabase (DB + private Storage) -> real Claude. SYNTHETIC data.

Skipped unless both Supabase and Anthropic credentials are configured. Cleans up after itself.
Set SAVE_API_SAMPLES=path.json to dump the real responses (used for FRONTEND_API.md).
"""
import asyncio
import json
import os
import time
from uuid import UUID

import httpx
import pytest

from app.config import Settings
from app.main import create_app
from app.services.repository import SupabaseRepository
from app.services.storage import SupabaseStorage
from app.services.supabase import SupabaseClient
from tests.test_live_claude import blank_image, label_image

_s = Settings()
pytestmark = pytest.mark.skipif(
    bool(_s.config_errors() or not _s.anthropic_api_key), reason="live Supabase + Anthropic credentials not set"
)


async def poll(c, run_id, h, tries=90):
    body = None
    for _ in range(tries):
        body = (await c.get(f"/api/runs/{run_id}", headers=h)).json()
        if body["status"] not in ("queued", "running"):
            return body
        await asyncio.sleep(1)
    return body


async def test_live_api_full_flow_persists_and_retrieves_survey(capsys):
    sb = SupabaseClient(_s)
    repo, storage = SupabaseRepository(sb), SupabaseStorage(sb)
    app = create_app(_s, repo=repo, storage=storage)  # Claude provider built from ANTHROPIC_API_KEY
    h = {"X-API-Key": _s.api_key}
    samples: dict = {}
    home_id = None
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t", timeout=120) as c:
            assert (await c.get("/health")).json() == {"status": "ok"}
            r = await c.post("/api/homes", json={"label": "Demo home (synthetic)"}, headers=h)
            home_id = r.json()["id"]
            samples["POST /api/homes"] = r.json()
            homes = (await c.get("/api/homes", headers=h)).json()
            assert any(x["id"] == home_id for x in homes)
            samples["GET /api/homes (first item)"] = homes[0]

            files = [
                ("files", ("fuse_board.png", label_image(["MAIN FUSE", "63 A"]), "image/png")),
                ("files", ("unreadable.png", blank_image(), "image/png")),
            ]
            r = await c.post(f"/api/homes/{home_id}/assets", files=files, data={"notes": "Roof faces south-west. Main fuse is 40 A. Two adults live here."}, headers=h)
            assert r.status_code == 201, r.text
            samples["POST /api/homes/{home_id}/assets"] = r.json()
            assets = r.json()["assets"]

            t0 = time.monotonic()
            started = await c.post("/api/runs", json={"home_id": home_id}, headers=h)  # frontend contract
            assert started.status_code == 202
            samples["POST /api/runs (202)"] = started.json()
            run_id = started.json()["id"]
            dup = await c.post(f"/api/homes/{home_id}/runs", headers=h)  # alternate trigger, same implementation
            assert dup.status_code == 202 and dup.json()["id"] == run_id

            body = await poll(c, run_id, h)
            wall = time.monotonic() - t0
            assert body["status"] in ("completed", "partial"), body["errors"]
            assert body["survey"] and body["observations"]

            survey = (await c.get(f"/api/homes/{home_id}/survey", headers=h)).json()  # persisted in Supabase
            assert survey["run_id"] == run_id and survey["home_id"] == home_id
            assert {"home_id", "run_id", "schema_version", "status", "fields", "metrics"} <= set(survey)
            for f in survey["fields"]:
                assert {"field", "label", "category", "value", "status", "confidence", "evidence", "flags", "follow_up"} <= set(f)
                assert f["status"] in ("observed", "inferred", "uncertain", "conflicting", "missing")
                assert f["confidence"] in ("high", "medium", "low")
                for e in f["evidence"]:
                    assert {"asset_id", "type", "source", "observation"} <= set(e)
                    assert e["asset_id"] in {a["id"] for a in assets}
            assert any(f["status"] == "conflicting" and f["value"] is None for f in survey["fields"])  # 63 A photo vs 40 A notes
            samples["GET /api/homes/{home_id}/survey"] = survey
            samples["GET /api/runs/{run_id} (without survey/observations)"] = {k: v for k, v in body.items() if k not in ("survey", "observations")}
            samples["GET /api/runs/{run_id} observations (first 2)"] = body["observations"][:2]

            # Evidence preview: signed URL for a private asset works without credentials.
            u = (await c.get(f"/api/assets/{assets[0]['id']}/url", headers=h)).json()
            samples["GET /api/assets/{asset_id}/url"] = {**u, "url": u["url"].split("?")[0] + "?token=..."}
            async with httpx.AsyncClient() as anon:
                got = await anon.get(u["url"])
            assert got.status_code == 200 and got.headers["content-type"].startswith("image/")

            # Evaluation: unavailable without ground truth; computed only when reference values are supplied.
            ev = (await c.get(f"/api/runs/{run_id}/evaluation", headers=h)).json()
            assert ev["available"] is False
            samples["GET /api/runs/{run_id}/evaluation (no ground truth)"] = ev
            fuse_key = next(f["field"] for f in survey["fields"] if "fuse" in f["field"])
            ev2 = (await c.post(f"/api/runs/{run_id}/evaluation", json={"ground_truth": {fuse_key: "63 A", "roof.orientation": "South-West"}}, headers=h)).json()
            assert ev2["available"] is True and "field_accuracy" in ev2
            samples["POST /api/runs/{run_id}/evaluation (synthetic reference)"] = {k: ev2[k] for k in ("available", "field_accuracy", "coverage", "counts", "latency_seconds")}

            # Reconciliation can be repeated from stored observations without any vision call.
            before = body["metrics"]["assets"]
            rr = await c.post(f"/api/runs/{run_id}/reconcile", headers=h)
            assert rr.status_code == 202
            again = await poll(c, run_id, h)
            assert again["status"] in ("completed", "partial") and again["survey"]
            assert again["metrics"]["assets"] == before  # extraction results untouched
            samples["POST /api/runs/{run_id}/reconcile (202)"] = rr.json()

            with capsys.disabled():
                m = body["metrics"]
                print(f"\nLIVE API wall={wall:.1f}s run_total={m['total_seconds']}s stages={m['stage_seconds']} status={body['status']} counts={m['field_counts']} errors={[e['code'] for e in body['errors']]}")
                print(f"  survey fields={len(survey['fields'])} provisional={survey['provisional']} readiness={survey['readiness']} eval_accuracy={ev2['field_accuracy']}")
    finally:
        if home_id:
            for a in await repo.list_assets(UUID(home_id)):
                try:
                    await storage.delete(a["storage_path"])
                except Exception:
                    pass
            await sb.request("DELETE", "/rest/v1/homes", params={"id": f"eq.{home_id}"})
        await sb.aclose()
        for t in list(app.state.tasks):
            t.cancel()
        if os.getenv("SAVE_API_SAMPLES") and samples:
            with open(os.environ["SAVE_API_SAMPLES"], "w", encoding="utf-8") as fh:
                json.dump(samples, fh, indent=2, default=str)
