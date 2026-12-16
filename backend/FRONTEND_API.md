# Frontend API

> The Next.js app uses the contract in `src/contract/api.ts` (`/api/surveys/...`, `/api/template`), implemented by `backend/app/api/frontend.py` on top of the endpoints below. Both sets are served by the same FastAPI app. The sections below describe the underlying `/api/homes` and `/api/runs` endpoints, which remain available.

Base URL (dev): `http://localhost:8000`. Interactive docs: `/docs` (Swagger), `/openapi.json`.

Every `/api/*` request needs the header `X-API-Key: <API_KEY from backend .env>`. `/health` does not. Allowed browser origins come from `CORS_ORIGINS` in `.env` (default: localhost and 127.0.0.1 on ports 3000, 5173, 8080). Add your dev origin there if it differs.

Errors always look like `{"error": {"code": "...", "message": "...", "details": null}}`.
Codes you will see: `unauthorized` 401, `not_found` 404, `invalid_input` / `no_assets` / `no_input` 422, `provider_not_configured` 503, `run_active` 409, `survey_not_ready` 404.

## Flow

1. `POST /api/homes` -> `id`
2. `POST /api/homes/{home_id}/assets` (photos and/or notes, and optionally audio)
3. `POST /api/runs` with `{"home_id": "..."}` -> 202 and a `run.id`
4. Poll `GET /api/runs/{run_id}` every 2-3 s until `status` is `completed`, `partial` or `failed`. `stage` shows progress: `loading_assets`, `extracting`, `reconciling`, `validating`, `persisting`, `survey_complete`.
5. `GET /api/homes/{home_id}/survey` for the persisted survey. `GET /api/assets/{asset_id}/url` for a photo preview.

A run takes roughly 10-25 s for a few photos (measured on synthetic inputs). A repeated start request for a home with an active run returns that run, so double clicks are safe.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | `{"status":"ok"}` |
| GET | `/health/ready` | checks the database |
| GET | `/api/survey-schema` | active schema version and fields |
| GET | `/api/homes` | newest first |
| POST | `/api/homes` | body `{"label": "...", "metadata": {}}`, 201 |
| GET | `/api/homes/{home_id}/assets` | list of assets |
| POST | `/api/homes/{home_id}/assets` | multipart: `files` (jpeg/png/webp images, audio) and/or form field `notes`; 201 |
| POST | `/api/runs` | body `{"home_id": "..."}`, 202 |
| POST | `/api/homes/{home_id}/runs` | same implementation, no body, 202 |
| GET | `/api/runs/{run_id}` | status, errors, metrics, observations, `survey` when ready |
| POST | `/api/runs/{run_id}/reconcile` | re-run reconciliation from stored observations (no vision calls), 202. Poll the run again |
| GET | `/api/homes/{home_id}/survey` | latest completed or partial survey |
| GET | `/api/assets/{asset_id}/url` | signed URL, `?expires_in=300` (30-3600) |
| GET | `/api/runs/{run_id}/evaluation` | `available: false` unless ground truth exists |
| POST | `/api/runs/{run_id}/evaluation` | body `{"ground_truth": {"field.key": value}}` |

## Survey

Field names, labels and categories are dynamic. Render whatever arrives; do not hard-code field keys.

- `status`: `observed` | `inferred` | `uncertain` | `conflicting` | `missing`
- `confidence`: `high` | `medium` | `low`
- `value` is `null` for `missing` and `conflicting`. For `conflicting`, show `candidates` (each value with its own evidence) and the `follow_up`.
- `provisional: true` means no installer schema is configured and the field list was generated from the observations. A provisional survey is always `needs_information`.
- `readiness` is `ready_for_review` or `needs_information`. Neither means the install is safe or plan-ready.
- Evidence `type` is the asset kind: `image`, `audio` or `text`. Use `asset_id` with `/api/assets/{asset_id}/url` to preview a photo.

Real response (synthetic test home; shortened) from `GET /api/homes/{home_id}/survey`:

```json
{
  "home_id": "728cb1c9-4f86-4015-9ccc-d1027cfec988",
  "run_id": "5ac7bed0-b418-4e65-bc41-853f1e11793b",
  "schema_version": "0.0.0-placeholder",
  "provisional": true,
  "status": "partial",
  "readiness": "needs_information",
  "fields": [
    {
      "field": "electrical.main_fuse_rating",
      "label": "Main fuse rating",
      "category": "electrical",
      "value": null,
      "unit": "A",
      "status": "conflicting",
      "confidence": "low",
      "evidence": [
        {
          "asset_id": "3c452c36-eaf2-4398-8bf9-7c504cf6d1fe",
          "type": "image",
          "source": "photo: text label (main fuse rating)",
          "observation": "The second line of text reads '63 A'.",
          "observation_id": "obs_3c452c36_03",
          "excerpt": "63 A"
        },
        {
          "asset_id": "94a5cfa8-5447-4f25-87c0-d39e4f970ad6",
          "type": "text",
          "source": "typed notes",
          "observation": "The main fuse is stated as 40 A.",
          "observation_id": "obs_94a5cfa8_02",
          "excerpt": "Main fuse is 40 A."
        }
      ],
      "flags": [
        {"code": "photo_memo_conflict", "message": "Image label states 63 A while the memo states 40 A for the main fuse.", "severity": "warning", "field_key": "electrical.main_fuse_rating"}
      ],
      "follow_up": "The photo label shows 'MAIN FUSE 63 A' but the memo says 40 A. Which rating is correct? Please photograph the actual main fuse and its rating marking at the meter cupboard.",
      "candidates": [
        {"value": 63.0, "evidence": [{"asset_id": "3c452c36-...", "type": "image", "source": "photo: text label (main fuse rating)", "observation": "The second line of text reads '63 A'.", "observation_id": "obs_3c452c36_03", "excerpt": "63 A"}]},
        {"value": 40.0, "evidence": [{"asset_id": "94a5cfa8-...", "type": "text", "source": "typed notes", "observation": "The main fuse is stated as 40 A.", "observation_id": "obs_94a5cfa8_02", "excerpt": "Main fuse is 40 A."}]}
      ]
    },
    {
      "field": "roof.orientation",
      "label": "Roof orientation",
      "category": "roof",
      "value": "south-west",
      "unit": null,
      "status": "observed",
      "confidence": "medium",
      "evidence": [{"asset_id": "94a5cfa8-...", "type": "text", "source": "typed notes", "observation": "The roof faces south-west.", "observation_id": "obs_94a5cfa8_01", "excerpt": "Roof faces south-west."}],
      "flags": [],
      "follow_up": null,
      "candidates": []
    }
  ],
  "flags": [
    {"code": "unusable_image", "message": "An input image was unusable. ... a replacement photo of its intended subject is needed.", "severity": "warning", "field_key": null},
    {"code": "provisional_schema", "message": "No installer survey schema is configured; fields were generated from observations and are provisional", "severity": "info", "field_key": null}
  ],
  "metrics": {
    "total_seconds": 16.784,
    "stage_seconds": {"extracting": 5.846, "reconciling": 10.451, "validating": 0.071, "persisting": 0.18},
    "model": "claude-sonnet-5-5",
    "field_counts": {"missing": 7, "observed": 2, "conflicting": 1},
    "input_tokens": 7458,
    "output_tokens": 1523
  }
}
```

A missing field looks like this (real, from the same family of runs):

```json
{"field": "heating.boiler_type", "label": "Boiler type", "category": "heating", "value": null, "status": "missing", "confidence": "low", "evidence": [], "flags": [], "follow_up": "What type of boiler is installed? Please photograph the boiler and its data plate.", "candidates": []}
```

## Photo vs memo conflicts, and reviewing a field

When sources give different values for one field (for example the photo reads 63 A and the memo says 80 A), the field comes back with `status: "conflicting"`, `value: null`, `confidence: "low"`, a `conflict_reason`, and both claims in `candidates`. The backend never picks a side. Every item in `evidence` carries its own `value`: for a conflict, the competing value that item supports; for any other field, the field's value.

```json
{
  "field": "electrical.main_fuse_rating", "status": "conflicting", "value": null, "confidence": "low", "unit": "A",
  "conflict_reason": "photo: fuse label says 63 A; typed notes says 80 A. The sources disagree.",
  "evidence": [
    {"asset_id": "...", "type": "image", "source": "photo: fuse label", "observation": "The label reads 63 A.", "excerpt": "63 A", "value": 63},
    {"asset_id": "...", "type": "text", "source": "typed notes", "observation": "The main fuse is 80 A.", "excerpt": "The main fuse is 80 A.", "value": 80}
  ]
}
```

`GET /api/homes/{home_id}/survey` also returns `open_items` and `metrics.conflicting_fields` (unresolved conflicts) plus `metrics.resolved_conflicts`. `GET /api/homes` returns `status` and `open_items` for each home. These counts follow the same rule as the web app's `src/lib/open-items.ts`: an unresolved conflict is an open item, and `POST /api/surveys/{id}/submit` returns `409` with code `OPEN_ITEMS` until none are left.

**Resolve a field:** `PATCH /api/homes/{home_id}/survey/fields/{field}`

```json
{"value": "63 A", "review_status": "confirmed", "note": "Chose photo evidence"}
```

- `review_status` is `confirmed`, `edited` or `not_available`. `confirmed` and `edited` need a value (`"63 A"` is stored as `63` for a field measured in `A`). `not_available` needs a `note`.
- The decision is stored with the home. The AI output is not changed: `status`, `evidence` and `candidates` stay as they were, and the AI's value is kept as `original_value`. The reviewed field gets `value`, `review_status` and `review_note`.
- The response is the updated survey, with the conflict counts and `open_items` already recomputed. The web app's `/api/surveys/{id}` routes read the same decisions.

For the web app, a conflict is the flag `kind: "conflict"`. Its field evidence has one item per competing value with `value` set. Other evidence items omit `value`, because the UI treats a missing key and `null` differently.

## Other responses

`POST /api/runs` (202), `GET /api/runs/{run_id}` while queued or running:

```json
{
  "id": "5ac7bed0-b418-4e65-bc41-853f1e11793b",
  "home_id": "728cb1c9-4f86-4015-9ccc-d1027cfec988",
  "schema_version": "0.0.0-placeholder",
  "status": "queued",
  "stage": null,
  "errors": [],
  "metrics": {},
  "observations": [],
  "created_at": "2026-12-16T18:23:29.782873Z",
  "completed_at": null,
  "survey": null
}
```

When finished, `status` is `completed` or `partial`, `stage` is `survey_complete`, `survey` is filled in, and `errors` lists failed inputs, for example `{"code": "unusable_image", "kind": "image", "asset_id": "...", "message": "..."}`. `metrics.assets` has per-asset timings, image classification and issues. `observations` holds every extracted fact, each with `id`, `asset_id`, `statement`, `quote`, `legibility` (`clear`, `partial`, `unreadable`) and, for audio, `timestamp_start_s` / `timestamp_end_s`.

`GET /api/assets/{asset_id}/url`:

```json
{"asset_id": "3c452c36-eaf2-4398-8bf9-7c504cf6d1fe", "kind": "image", "mime_type": "image/png", "url": "https://<project>.supabase.co/storage/v1/object/sign/site-visits/...?token=...", "expires_in": 300}
```

`GET /api/runs/{run_id}/evaluation` with no reference data:

```json
{"available": false, "reason": "No installer ground truth available for this run; accuracy not computed.", "latency_seconds": 16.784, "coverage": {"populated": 2, "total": 10, "value": 0.2}}
```

`POST /api/runs/{run_id}/evaluation` with `{"ground_truth": {"electrical.main_fuse_rating": "63 A", "roof.orientation": "South-West"}}` returns (shortened): `available`, `field_accuracy`, `coverage`, `counts` (`reference_fields`, `correct`, `incorrect`, `missing`), `correct_fields`, `incorrect_fields`, `missing_fields`, `latency_seconds`. Accuracy is `correct / reference fields with a known value`; a missing prediction counts as incorrect. The reference values are used only by this endpoint and never reach the extraction or reconciliation prompts.

`POST /api/homes/{home_id}/assets` (201): `{"assets": [{"id": "...", "home_id": "...", "kind": "image|audio|text", "storage_path": "...", "mime_type": "image/png", "metadata": {"size_bytes": 1234, "original_filename": "fuse.png"}, "created_at": "..."}]}`.
