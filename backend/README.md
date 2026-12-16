# Site Visit Copilot - Backend

FastAPI service for the Reonic Site Visit Copilot. The pipeline runs ingestion, parallel extraction, context aggregation, Claude reconciliation, deterministic validation and Supabase persistence. See `FRONTEND_API.md` for the frontend contract.

## Layout

```
app/
  main.py            app factory, CORS, startup config validation
  config.py          env-based Settings and config_errors()
  errors.py          consistent JSON errors {error: {code, message}}
  logging_config.py  logging setup (no raw household data or secrets)
  api/routes.py      /api/homes, /api/runs endpoints and API-key dependency
  api/frontend.py    adapter for the web app's contract: /api/surveys/..., /api/template
  models/contracts.py  Pydantic contracts (observations, evidence, fields, flags, results)
  schemas/site_survey.json  versioned survey schema (placeholder, no fields yet)
  services/          supabase client, repository, private storage, schema loader
  pipeline/ingestion.py  MIME/size/notes validation
  providers/base.py  provider interface (used from Phase 2)
migrations/001_initial.sql
tests/
```

## Setup

Requires Python 3.11+.

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1      # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env             # then fill in values
```

1. Create a Supabase project.
2. Apply `migrations/001_initial.sql`. Either paste it into the Supabase SQL editor, or set `SUPABASE_DB_URL` in `.env` (Session pooler string if you have no IPv6), run `pip install -r requirements-dev.txt`, then `python scripts/apply_migration.py` (report only) and `python scripts/apply_migration.py --apply`. The script aborts if an existing table conflicts. It creates the tables, enables RLS with no policies, and creates the private `site-visits` bucket.
3. In `.env` set `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (an `sb_secret_...` key; the legacy `SUPABASE_SERVICE_ROLE_KEY` also works; server only, never ship to the browser), and a random `API_KEY`. Do not use the publishable key on the server. Set `ANTHROPIC_API_KEY` for extraction (optional `AI_MODEL`, default `claude-sonnet-5-5`; list available models with `GET https://api.anthropic.com/v1/models`). Set `OPENAI_API_KEY` for voice-memo transcription (Whisper); without it `POST /api/surveys/{id}/transcribe` returns a clear 503 and users type notes instead. Without the Anthropic key the run endpoint returns 503.

The server refuses to start if `API_KEY` is missing or `change-me`, Supabase settings are missing, or `CORS_ORIGINS` contains `*`.

## Run (backend startup)

```powershell
python -m uvicorn app.main:app --port 8000
```

Do not use `--reload` while testing runs: AI jobs run inside this process and a reload kills them. Run a single instance. On startup, runs left queued or running by a previous process are marked failed.

OpenAPI docs: http://localhost:8000/docs

## Endpoints

All `/api/*` routes require the header `X-API-Key: <API_KEY>`.

| Method | Path | Notes |
|---|---|---|
| GET | /health | Liveness, no auth |
| GET | /health/ready | Checks database connectivity, no auth |
| GET | /api/survey-schema | Active versioned schema |
| POST | /api/homes | JSON `{label, metadata?}`, returns 201 |
| POST | /api/homes/{home_id}/assets | multipart `files` and/or form `notes`, returns 201 |

| POST | /api/homes/{home_id}/runs | Start extraction, returns 202. A repeat call returns the active run instead of starting another |
| GET | /api/runs/{run_id} | Stage, status, errors, metrics, observations |
| GET | /api/homes/{home_id}/survey | Latest persisted survey, 404 `survey_not_ready` before the first one |
| POST | /api/runs | Same as the per-home trigger, with `{"home_id": ...}` in the body |
| GET | /api/homes, /api/homes/{id}/assets, /api/assets/{id}/url | Listing and signed preview URLs |
| POST | /api/runs/{id}/reconcile | Repeat reconciliation from stored observations |
| GET/POST | /api/runs/{id}/evaluation | Evaluation against ground truth; `available:false` if none |
| PATCH | /api/homes/{id}/survey/fields/{field} | Installer review of one field (`value`, `review_status`, `note`); see `FRONTEND_API.md` |

`GET /api/homes` also returns `status` and `open_items`. `GET /api/homes/{id}/survey` returns `open_items` and `metrics.conflicting_fields`, with installer reviews applied.

Errors on `/api/homes` and `/api/runs` have the shape `{"error": {"code": "...", "message": "..."}}`. The web app's routes (`/api/surveys/...`, `/api/template`) return `{"error": "<message>", "code": "..."}` as its contract requires.

### Web app routes (`app/api/frontend.py`)

`GET/POST /api/surveys`, `GET /api/surveys/{id}`, photos (`POST`, `PATCH`, `DELETE`), `POST .../memo`, `POST .../transcribe`, `POST .../generate`, `GET .../status`, `PATCH .../fields/{key}`, `POST .../flags/{id}/resolve`, `POST .../submit` (409 `open_items` until every open item is resolved), `GET .../accuracy`, `GET /api/template`. A survey id is the home UUID. Installer edits and flag resolutions are stored in `homes.metadata`, so the AI output is never overwritten. In the web app these are reached through the Next.js proxy, which adds `X-API-Key`.

## Docker

`Dockerfile` builds a single-process image for a persistent host (Render, Railway, Fly.io). It honours `PORT`. Pass the same variables as `.env` through the host's secret settings, never in the image.

Example:

```powershell
curl -H "X-API-Key: $KEY" -H "Content-Type: application/json" -d '{"label":"home-1"}' http://localhost:8000/api/homes
curl -H "X-API-Key: $KEY" -F "files=@roof.jpg" -F "notes=Main fuse 63A" http://localhost:8000/api/homes/<home_id>/assets
```

## Extraction pipeline

`app/pipeline/orchestrator.py` loads a home's assets from private Storage and extracts concurrently (bounded by `EXTRACTION_CONCURRENCY`):
- Photos: resized, sent to Claude with the schema as a prompt hint. Photos are classified by content, never by filename or order.
- Typed notes bypass transcription. Audio goes through `providers/whisper.py`, then the same text extraction.
- Each observation has a stable ID (`obs_<asset8>_<n>`), source asset, exact quote and legibility. Quotes from notes and transcripts are checked against the source text and dropped if not found.
- A failed or unusable asset is recorded in `errors`; other assets continue. Status is `completed`, `partial` or `failed`.
- `app/pipeline/context.py` builds the per-home context and rejects observations from other homes or runs.
- Runs execute in-process. Restart recovery is not guaranteed: on startup, runs left queued or running are marked `failed`.

## Reconciliation and validation

`pipeline/reconcile.py` sends Claude only this home's observations plus the schema. `pipeline/validate.py` then checks the output: cited observation IDs must exist for this home and run, values must fit the schema type, unsupported claims are downgraded to `missing`, conflicts keep `value: null` with candidates, and confidence is capped by evidence quality. With no schema fields the survey is generated dynamically and marked `provisional`. `evaluation/metrics.py` is separate and is the only place ground truth is read (`GROUND_TRUTH_DIR/{home_id}.json` or the POST body).

## Survey schema

`app/schemas/site_survey.json` is versioned and currently has no fields, because they must be derived from the supplied installer survey. Set `SURVEY_SCHEMA_PATH` to load another file.

## Tests

```powershell
python -m pytest
```

Unit, pipeline and API tests use in-memory fakes and mocked providers. `test_live_claude.py` and `test_live_pipeline_api.py` call real Claude (and Supabase) on synthetic images. `tests/test_live_supabase.py` (connectivity, database CRUD, private bucket upload/download/signed URL) runs only when `backend/.env` has valid credentials, and deletes everything it creates.

## Notes

- Storage paths are `{home_id}/{asset_id}/{filename}` in the private bucket. Files are never served publicly.
- There is no task runner yet. Restart recovery for runs will be documented when runs are added.



