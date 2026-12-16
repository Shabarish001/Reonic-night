"""Photo vs memo conflict: detection, per-source values, counts, submit blocking and resolution (no network).

Scenario: the photo shows 63 A, the memo says 80 A.
"""
import asyncio
import re

import pytest

from app.models.contracts import RawObservation, ReconCandidate, ReconField, ReconOutput, TextExtraction
from app.pipeline.context import build_context
from app.pipeline.validate import validate_survey
from app.providers.base import StructuredResult, Usage
from tests.conftest import HEADERS
from tests.fakes import FakeProvider, img
from tests.test_extraction import TEST_SCHEMA
from tests.test_extraction import png as real_png
from tests.test_frontend_adapter import make

FIELD = "electrical.main_fuse_rating"
OBS_LINE = re.compile(r"\[(obs_[0-9a-f]+_\d+)\] \((image|memo)/[^)]*\) (.*)")


class ConflictProvider(FakeProvider):
    """Extraction is scripted. Reconciliation reads the real observation IDs from the prompt, like the model would."""

    def __init__(self, recon_status="conflicting"):
        super().__init__(
            image_results=[img(obs=(("Main fuse marked 63 A", "63 A"),))],
            text_result=TextExtraction(observations=[RawObservation(statement="Main fuse is 80 A", quote="main fuse is 80 A")]),
        )
        self.recon_status = recon_status

    async def extract_structured(self, *, system, user_text, images, response_model, max_tokens=None):
        if response_model is not ReconOutput:
            return await super().extract_structured(system=system, user_text=user_text, images=images, response_model=response_model, max_tokens=max_tokens)
        obs = OBS_LINE.findall(user_text)
        photo = next(i for i, kind, text in obs if kind == "image" and "63" in text)
        memo = next(i for i, kind, text in obs if kind == "memo" and "80" in text)
        field = ReconField(
            field=FIELD, label="Main fuse rating", category="electrical", unit="A",
            value=None if self.recon_status == "conflicting" else 63,
            status=self.recon_status, confidence="low" if self.recon_status == "conflicting" else "high",
            observation_ids=[photo, memo],
            candidates=[ReconCandidate(value=63, observation_ids=[photo]), ReconCandidate(value=80, observation_ids=[memo])],
            follow_up="Which fuse rating is correct? Photograph the fuse.",
        )
        return StructuredResult(ReconOutput(fields=[field]), Usage(input_tokens=5, output_tokens=5))


async def build_home(c, app):
    """Native API: create home, upload the 63 A photo and the 80 A memo, run, wait."""
    hid = (await c.post("/api/homes", json={"label": "Conflict home"}, headers=HEADERS)).json()["id"]
    r = await c.post(
        f"/api/homes/{hid}/assets",
        files=[("files", ("fuse.png", real_png(), "image/png"))],
        data={"notes": "The main fuse is 80 A."},
        headers=HEADERS,
    )
    assert r.status_code == 201, r.text
    assert (await c.post(f"/api/homes/{hid}/runs", headers=HEADERS)).status_code == 202
    await asyncio.gather(*app.state.tasks)
    return hid


async def test_conflict_detection_evidence_values_confidence_and_counts():
    c, repo, storage, app = make(provider=ConflictProvider())
    async with c:
        hid = await build_home(c, app)
        s = (await c.get(f"/api/homes/{hid}/survey", headers=HEADERS)).json()
        f = next(x for x in s["fields"] if x["field"] == FIELD)

        # 1 + 3: flagged conflicting, no silent pick, low confidence, reason given
        assert f["status"] == "conflicting" and f["value"] is None and f["confidence"] == "low"
        assert "63" in f["conflict_reason"] and "80" in f["conflict_reason"] and "disagree" in f["conflict_reason"]
        # 2: each evidence item carries its own value plus asset_id, type, source and observation
        by_type = {e["type"]: e for e in f["evidence"]}
        assert set(by_type) == {"image", "text"}
        assert by_type["image"]["value"] == 63 and by_type["text"]["value"] == 80
        for e in f["evidence"]:
            assert e["asset_id"] and e["type"] and e["source"] and e["observation"]
        assert by_type["image"]["asset_id"] != by_type["text"]["asset_id"]
        assert {c_["value"] for c_ in f["candidates"]} == {63, 80}
        # 4: counts
        assert s["metrics"]["conflicting_fields"] == 1 and s["open_items"] >= 1
        listing = next(h for h in (await c.get("/api/homes", headers=HEADERS)).json() if h["id"] == hid)
        assert listing["status"] == "review" and listing["open_items"] >= 1


async def test_conflict_blocks_submit_and_resolution_via_patch_unblocks_it():
    c, repo, storage, app = make(provider=ConflictProvider())
    async with c:
        hid = await build_home(c, app)
        before = (await c.get(f"/api/homes/{hid}/survey", headers=HEADERS)).json()
        original = next(x for x in before["fields"] if x["field"] == FIELD)

        # Frontend adapter shows the same conflict: open conflict flag, one value per source, submit blocked
        fe = (await c.get(f"/api/surveys/{hid}", headers=HEADERS)).json()
        flag = next(f for f in fe["flags"] if f["kind"] == "conflict")
        assert flag["fieldKey"] == FIELD and flag["resolved"] is False and "63" in flag["reason"] and "80" in flag["reason"]
        fe_field = next(f for f in fe["fields"] if f["key"] == FIELD)
        valued = [e for e in fe_field["evidence"] if "value" in e]
        assert sorted(e["value"] for e in valued) == [63, 80] and {e["kind"] for e in valued} == {"photo", "memo"}
        assert next(s for s in (await c.get("/api/surveys", headers=HEADERS)).json() if s["id"] == hid)["openItems"] >= 1
        blocked = await c.post(f"/api/surveys/{hid}/submit", headers=HEADERS)
        assert blocked.status_code == 409 and blocked.json()["code"] == "OPEN_ITEMS"

        # Resolve with the documented request
        r = await c.patch(
            f"/api/homes/{hid}/survey/fields/{FIELD}",
            json={"value": "63 A", "review_status": "confirmed", "note": "Chose photo evidence"},
            headers=HEADERS,
        )
        assert r.status_code == 200, r.text
        s = r.json()
        f = next(x for x in s["fields"] if x["field"] == FIELD)
        assert f["value"] == 63 and f["review_status"] == "confirmed" and f["review_note"] == "Chose photo evidence"
        # original AI output preserved
        assert f["status"] == "conflicting" and f["confidence"] == "low"
        assert f["evidence"] == original["evidence"] and f["candidates"] == original["candidates"]
        # counts updated
        assert s["metrics"]["conflicting_fields"] == 0 and s["metrics"]["resolved_conflicts"] == 1 and s["open_items"] == 0

        # persisted: a fresh read and the frontend adapter agree
        again = (await c.get(f"/api/homes/{hid}/survey", headers=HEADERS)).json()
        assert next(x for x in again["fields"] if x["field"] == FIELD)["review_note"] == "Chose photo evidence"
        assert again["metrics"]["conflicting_fields"] == 0
        fe2 = (await c.get(f"/api/surveys/{hid}", headers=HEADERS)).json()
        assert next(f for f in fe2["flags"] if f["kind"] == "conflict")["resolved"] is True
        assert next(f for f in fe2["fields"] if f["key"] == FIELD)["status"] == "confirmed"
        assert next(f for f in fe2["fields"] if f["key"] == FIELD)["value"] == 63
        assert next(h for h in (await c.get("/api/homes", headers=HEADERS)).json() if h["id"] == hid)["open_items"] == 0

        ok = await c.post(f"/api/surveys/{hid}/submit", headers=HEADERS)
        assert ok.status_code == 200 and ok.json()["status"] == "submitted"


async def test_review_validation_and_not_available_path():
    c, repo, storage, app = make(provider=ConflictProvider())
    async with c:
        hid = await build_home(c, app)
        url = f"/api/homes/{hid}/survey/fields/{FIELD}"
        # confirming a conflicting field needs a chosen value
        assert (await c.patch(url, json={"review_status": "confirmed"}, headers=HEADERS)).json()["error"]["code"] == "value_required"
        # not_available needs a reason
        assert (await c.patch(url, json={"review_status": "not_available"}, headers=HEADERS)).json()["error"]["code"] == "note_required"
        assert (await c.patch(url, json={"review_status": "maybe", "value": 1}, headers=HEADERS)).status_code == 422
        assert (await c.patch(f"/api/homes/{hid}/survey/fields/no.such_field", json={"review_status": "edited", "value": 1}, headers=HEADERS)).status_code == 404
        assert (await c.patch(url, json={"review_status": "edited", "value": 1})).status_code == 401
        ok = await c.patch(url, json={"review_status": "not_available", "note": "Fuse not accessible"}, headers=HEADERS)
        f = next(x for x in ok.json()["fields"] if x["field"] == FIELD)
        assert ok.status_code == 200 and f["value"] is None and f["review_status"] == "not_available"
        assert ok.json()["metrics"]["conflicting_fields"] == 0


async def test_survey_before_any_run_and_unknown_home():
    c, *_ = make(provider=ConflictProvider())
    async with c:
        hid = (await c.post("/api/homes", json={"label": "Empty"}, headers=HEADERS)).json()["id"]
        r = await c.patch(f"/api/homes/{hid}/survey/fields/{FIELD}", json={"review_status": "edited", "value": 1}, headers=HEADERS)
        assert r.status_code == 404 and r.json()["error"]["code"] == "survey_not_ready"
        listing = next(h for h in (await c.get("/api/homes", headers=HEADERS)).json() if h["id"] == hid)
        assert listing["status"] == "capturing" and listing["open_items"] == 0


async def test_model_choosing_a_winner_is_overridden_when_sources_differ():
    """If the model returns `observed` but its own candidates disagree, validation must say conflicting."""
    c, repo, storage, app = make(provider=ConflictProvider(recon_status="observed"))
    async with c:
        hid = await build_home(c, app)
        s = (await c.get(f"/api/homes/{hid}/survey", headers=HEADERS)).json()
        f = next(x for x in s["fields"] if x["field"] == FIELD)
        assert f["status"] == "conflicting" and f["value"] is None and f["confidence"] == "low"
        assert any(fl["code"] == "conflict_detected" for fl in f["flags"])
        assert s["metrics"]["conflicting_fields"] == 1


@pytest.mark.parametrize("a,b,conflict", [(63, "63 A", False), (63.0, 63, False), ("63", 63, False), (63, 80, True), ("gG", "gL", True)])
def test_value_comparison_ignores_formatting_not_substance(a, b, conflict):
    from uuid import uuid4

    from app.models.contracts import Observation, SourceType

    home, run, a1, a2 = uuid4(), uuid4(), uuid4(), uuid4()
    obs = [
        Observation(id="o1", home_id=home, run_id=run, asset_id=a1, source_type=SourceType.image, asset_kind="image", statement="x"),
        Observation(id="o2", home_id=home, run_id=run, asset_id=a2, source_type=SourceType.memo, asset_kind="text", statement="y"),
    ]
    ctx = build_context(home, run, obs)
    rf = ReconField(
        field=FIELD, label="Fuse", category="electrical", value=63, status="observed", confidence="high", observation_ids=["o1", "o2"],
        candidates=[ReconCandidate(value=a, observation_ids=["o1"]), ReconCandidate(value=b, observation_ids=["o2"])],
    )
    fields, _ = validate_survey(ReconOutput(fields=[rf]), ctx, type(TEST_SCHEMA).model_validate({"version": "x", "categories": ["electrical"], "fields": []}))
    assert (fields[0].status.value == "conflicting") is conflict
