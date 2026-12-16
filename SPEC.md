# Site Visit Copilot — Global Backend Specification

## 1. Mission
Build a multimodal AI copilot that converts residential installer site-visit photos and a short voice memo or text notes into a structured, evidence-backed survey for renewable energy planners. Extract facts, cross-check sources, identify missing information and conflicts, and adapt to an unseen home or changed requirements without breaking.

## 2. Scope and success criteria
- Accept the supplied five photos per home and one short memo/notes; tolerate variable photo counts and missing or unreadable inputs.
- Extract roof, electrical, heating, installation-space and household fields, using the actual installer survey as the schema reference.
- Return a structured survey with evidence, confidence and flags per field.
- Compare results with held-out installer surveys and report measured accuracy, coverage, evidence validity and latency.
- Provide frontend APIs and a working end-to-end demo. Preserve partial results on recoverable failures.
- Do not design equipment, fabricate measurements, or declare installation safety. A survey requiring review is not plan-ready.

## 3. Stack and design principles
Python 3.11+, FastAPI, Pydantic, asynchronous provider clients, Supabase PostgreSQL and private Storage, pytest. Use a provider adapter for multimodal structured output and speech transcription. Select the actual model based on available credentials. No RAG by default; the supplied inputs are small. No autonomous multi-agent framework required. Separate extraction, reconciliation, validation, persistence and evaluation. Do not send installer ground truth to the inference pipeline.

## 4. Data flow
1. Ingest home photos and memo/notes; assign stable home, asset and run IDs. Validate MIME, size and input availability. Upload assets to private Storage.
2. Load a versioned survey schema derived from the supplied installer survey. Each field defines key, category, type, unit, required/applicability rule and optional allowed values.
3. Run vision extraction per image concurrently (bounded concurrency) and speech transcription in parallel; bypass transcription for supplied text. Each extraction returns atomic observations with source IDs and exact visible markings or transcript quotes, and optional bounding boxes/timestamps only when supported.
4. Construct context from observations and the field schema. Run reconciliation to map evidence to fields, normalize units and identify conflicting observations. Keep unrelated homes isolated. Raw files remain available for focused verification.
5. Validate structured output with Pydantic and deterministic field rules. Check all referenced evidence IDs exist and belong to this home/run. Check required fields, types, units, applicability and incompatible facts. Source existence alone does not establish semantic correctness; verify important claims against the source when uncertain.
6. Retry only failed or ambiguous extraction/verification steps, at most once by default, with timeout and bounded token budget. Preserve partial results and report unresolved issues. Never fill unsupported values by guessing.
7. Persist final survey, observations, flags and run metrics. Expose status and results to frontend. Permit installer correction while retaining provenance and original AI output.
8. Evaluate held-out results against reference surveys in a separate evaluation path.

## 5. Field contract
Every schema field appears in the response, even if missing. Proposed format (illustrative, not dataset truth):

```json
{
  "field_key": "electrical.main_fuse_rating",
  "category": "electrical",
  "value": 63,
  "unit": "A",
  "status": "observed",
  "confidence": "high",
  "evidence": [
    {"asset_id": "photo_03", "observation_id": "obs_12", "excerpt": "63A marking visible"}
  ],
  "flags": [],
  "follow_up": null,
  "candidates": []
}
```

Statuses: observed, inferred, uncertain, conflicting, missing, not_applicable. Inferred values must be explicitly labelled; missing and unresolved conflicting values are null, with candidates retained for conflict review. Not-applicable requires a justified applicability rule. Confidence: high/medium/low/none, based on evidence quality and agreement, not claimed calibrated probabilities. Missing fields must include an actionable follow-up where relevant. Memo assertions and image observations retain distinct provenance.

Survey response: home_id, run_id, schema_version, status (queued/running/completed/partial/failed), readiness (ready_for_review/needs_information), fields[], flags[], metrics. No automatic safety certification.

## 6. Database (MVP)
- homes: id UUID PK, label, created_at, metadata JSONB.
- assets: id UUID PK, home_id FK, kind (image/audio/text), storage_path, mime_type, metadata JSONB, created_at.
- pipeline_runs: id UUID PK, home_id FK, schema_version, status, stage, observations JSONB, errors JSONB, metrics JSONB, created_at, completed_at.
- surveys: id UUID PK, run_id FK unique, home_id FK, schema_version, result JSONB, created_at.
- evaluations (optional): id UUID PK, run_id FK, metrics JSONB, details JSONB, created_at.

Use JSONB for evidence and fields to avoid unnecessary migrations during wildcard. Private storage bucket `site-visits`, paths `{home_id}/{asset_id}/{filename}`. Server-side secrets only; do not expose service-role keys to browser. Enable RLS and no public access by default; use signed URLs or authenticated backend delivery. Do not log raw household information or secrets. Do not use real personal data outside authorized environments.

## 7. API contract
- GET /health — process health.
- GET /api/survey-schema — active versioned field definitions.
- POST /api/homes — create home.
- POST /api/homes/{home_id}/assets — multipart uploads and/or text notes.
- POST /api/homes/{home_id}/runs — start processing; return run_id and status (202).
- GET /api/runs/{run_id} — stage, status, timings, errors and survey when available.
- GET /api/homes/{home_id}/survey — latest completed/partial survey.

For hackathon, polling every 2–3 seconds is enough. An in-process task runner is acceptable for a single-instance demo; persist status and document that restart recovery is not guaranteed. Protect endpoints and restrict CORS to intended frontend origins. Return consistent errors. Avoid duplicate processing on accidental repeated requests. Publish OpenAPI contract immediately.

## 8. Suggested package structure
```
backend/
  app/
    main.py
    config.py
    api/routes.py
    models/contracts.py
    schemas/site_survey.json
    services/storage.py
    services/repository.py
    providers/base.py
    providers/multimodal.py
    pipeline/ingestion.py
    pipeline/vision.py
    pipeline/speech.py
    pipeline/context.py
    pipeline/reconcile.py
    pipeline/validate.py
    pipeline/orchestrator.py
    evaluation/metrics.py
  migrations/001_initial.sql
  tests/
  .env.example
  requirements.txt
  README.md
SPEC.md
```

## 9. Evaluation protocol
Use two of the three supplied sample homes for development and reserve one for initial held-out evaluation if the dataset permits. Do not tune prompts on held-out answers. Evaluate the wildcard home separately using its reference survey if provided. Normalize types, units and equivalent labels using explicit comparison rules; manually review evidence where necessary.
- Field accuracy: correct predicted applicable reference fields / all applicable reference fields with known values (missing predictions count as incorrect).
- Coverage: populated applicable fields / all applicable fields; report unsupported predictions separately.
- Evidence validity: supported populated claims / populated claims reviewed; manual audit or independent verification with stated method.
- Missing-field recall: correctly flagged missing fields / truly missing fields, requiring source-level annotation; mark unavailable if labels do not exist.
- Conflict detection: compare against manually labelled conflicts; report count and outcomes.
- Latency: elapsed time per home; report sample size and per-home timings.
- Never present mocked metrics as real performance. If reference data is unavailable, report only measurable operational metrics and label evaluation limitations.

## 10. Test cases
| Case | Expected behavior |
|---|---|
| Complete home, clear evidence | Valid survey, supported values, correct source links |
| Missing meter photo | Electrical fields lacking support flagged; other fields still populated |
| Blurry/unreadable label | No invented fuse rating; uncertain/missing status and follow-up |
| Conflicting image and memo | Conflict retained, value unresolved unless verified, both sources shown |
| Memo unavailable or unintelligible | Vision proceeds; relevant household fields flagged |
| Text notes instead of audio | Transcription bypassed |
| Extra or shuffled photos | No positional assumptions; classify by content |
| Unfamiliar heating/electrical equipment | Preserve observed facts; flag unknown component rather than force known category |
| Changed survey schema | Existing observations can be remapped; new unsupported fields flagged |
| Invalid model JSON or wrong field type | Bounded retry then partial/error result, no crash |
| Fabricated evidence ID | Reject unsupported field claim |
| Evidence belongs to another home | Reject cross-home reference |
| Provider timeout / rate limit | Bounded retry; persist partial state and error |
| Repeated run request | No accidental duplicate active processing |
| Invalid file or unauthorized access | Reject safely |
| Instruction embedded in memo/image | Treat as untrusted evidence, not system instructions |
| Held-out ground truth | Evaluation measures real results without leakage into model context |

## 11. Implementation sequence
P0: scaffold, schema/API contract, database/storage, provider adapter, vision/speech, reconciliation, validation, end-to-end run, held-out evaluation. P1: focused retry, evidence preview, richer execution traces, installer corrections. Defer RAG, full queue infrastructure and complex agent frameworks.

## 12. Demo and judging
Show upload of an unseen home, real stage progress, structured survey, photo/transcript evidence, missing information and a genuine ambiguity/conflict if present. Show measured evaluation results and wildcard adaptation. Explain why modular extraction and deterministic validation are used. Submit working demo and code link. Three-minute demo; prioritize reliability and clarity over extra features.

## 13. Open decisions
Actual sample schema, accepted file types, model/provider, access credentials and reference survey availability must be confirmed from supplied data. Proposed field names and examples are not claims about the dataset. Ask Reonic experts which fields are mandatory and which errors are most costly. Keep secrets out of source control.
