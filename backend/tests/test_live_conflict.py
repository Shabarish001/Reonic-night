"""Real Claude on SYNTHETIC inputs: photo shows 63 A, memo says 80 A. In-memory database and storage.

Skipped without ANTHROPIC_API_KEY. This checks behaviour on one synthetic case, not real-world accuracy.
"""
import asyncio
import io

import pytest
from PIL import Image, ImageDraw, ImageFont

from app.config import Settings
from app.providers.multimodal import ClaudeProvider
from tests.conftest import HEADERS
from tests.test_frontend_adapter import make

_s = Settings()
pytestmark = pytest.mark.skipif(not _s.anthropic_api_key, reason="ANTHROPIC_API_KEY not set")


def fuse_photo() -> bytes:
    im = Image.new("RGB", (900, 500), (225, 225, 225))
    d = ImageDraw.Draw(im)
    f = ImageFont.load_default(size=56)
    d.text((40, 60), "MAIN FUSE", fill=(10, 10, 10), font=f)
    d.text((40, 170), "63 A", fill=(10, 10, 10), font=f)
    out = io.BytesIO()
    im.save(out, format="PNG")
    return out.getvalue()


async def test_real_claude_63a_photo_vs_80a_memo_end_to_end(capsys):
    provider = ClaudeProvider(Settings(_env_file=None, anthropic_api_key=_s.anthropic_api_key, ai_model=_s.ai_model))
    c, repo, storage, app = make(provider=provider)
    try:
        async with c:
            hid = (await c.post("/api/homes", json={"label": "Live conflict"}, headers=HEADERS)).json()["id"]
            await c.post(
                f"/api/homes/{hid}/assets",
                files=[("files", ("fuse.png", fuse_photo(), "image/png"))],
                data={"notes": "Roof faces south. The main fuse is 80 A."},
                headers=HEADERS,
            )
            await c.post(f"/api/homes/{hid}/runs", headers=HEADERS)
            await asyncio.gather(*app.state.tasks)

            s = (await c.get(f"/api/homes/{hid}/survey", headers=HEADERS)).json()
            fuse = [f for f in s["fields"] if "fuse" in f["field"]]
            with capsys.disabled():
                print(f"\nLIVE conflict: run={s['status']} total={s['metrics'].get('total_seconds')}s conflicting_fields={s['metrics']['conflicting_fields']} open_items={s['open_items']}")
                for f in fuse:
                    print(f"  {f['field']}: status={f['status']} value={f['value']} conf={f['confidence']}")
                    print(f"    reason: {f['conflict_reason']}")
                    for e in f["evidence"]:
                        print(f"    evidence {e['type']:5} value={e['value']!r:5} src={e['source']!r} excerpt={e['excerpt']!r}")

            f = next(x for x in fuse if x["status"] == "conflicting")  # detection
            assert f["value"] is None and f["confidence"] == "low"
            by_type = {}
            for e in f["evidence"]:
                if e["value"] is not None:
                    by_type.setdefault(e["type"], e["value"])
            assert by_type.get("image") == 63 and by_type.get("text") == 80  # individual evidence values
            assert all(e["asset_id"] and e["source"] and e["observation"] for e in f["evidence"])
            assert s["metrics"]["conflicting_fields"] >= 1 and s["open_items"] >= 1  # counts

            blocked = await c.post(f"/api/surveys/{hid}/submit", headers=HEADERS)  # submission blocked
            assert blocked.status_code == 409

            r = await c.patch(  # resolution
                f"/api/homes/{hid}/survey/fields/{f['field']}",
                json={"value": "63 A", "review_status": "confirmed", "note": "Chose photo evidence"},
                headers=HEADERS,
            )
            assert r.status_code == 200
            g = next(x for x in r.json()["fields"] if x["field"] == f["field"])
            assert g["value"] == 63 and g["review_note"] == "Chose photo evidence" and g["evidence"] == f["evidence"]
            assert r.json()["metrics"]["conflicting_fields"] == 0
    finally:
        await provider.aclose()
