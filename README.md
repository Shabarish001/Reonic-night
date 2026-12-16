# Site Visit Copilot — front end

From site visit photos and a 30-second voice memo to a plan-ready home. Built for the Reonic × Sync Night hackathon.

The whole front end runs **today, without a back end**: every API call is answered by a mock layer (MSW) in the browser. The back end replaces the mock by implementing the contract below. No screen code needs to change.

```bash
npm install
npm run dev          # http://localhost:3000
# add ?reset=1 to any URL to reset the demo data
```

## Running with the real backend

The browser calls this app's own `/api/*` routes. `src/app/api/[...path]/route.ts` is a server-side proxy that adds the backend `X-API-Key`, so the key never reaches the browser. The FastAPI backend (`backend/`) implements the contract below under `/api/surveys/...` and `/api/template`.

1. Backend (see `backend/README.md` for first-time setup and the `.env` values). From `backend/`:
   `.\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000`
2. Frontend, from the repo root: copy `.env.example` to `.env.local`, then `npm install` and `npm run dev` (http://localhost:3000).

`.env.local` needs `NEXT_PUBLIC_API_MOCKING=disabled` and `BACKEND_URL=http://127.0.0.1:8000`. The proxy reads the API key from `BACKEND_API_KEY`, or from `API_KEY` in the repo-root `.env`. Leave `NEXT_PUBLIC_API_MOCKING` unset to go back to the in-browser mock.

Notes: a survey id is the backend home UUID. The backend generates the field list from what it observes (provisional until an installer schema is configured), so the template in each `Survey` carries those fields. Photos must be JPEG, PNG or WebP (the SVG "Fill samples" button only works with the mock). Confidence is the backend's evidence-based high/medium/low, and `score` is a coarse band, not a probability.

## Pages (the approved flow)

| # | Page | Route | What it does |
|---|------|-------|--------------|
| 1 | Site visits | `/` | Today (next visit) and earlier visits (Plan-ready); “+ New home” |
| 1b | New site visit | `/new` | Address (or “Use my location”), customer name (type or pick a preset) → Start |
| 2 | Capture photos | `/surveys/:id/capture` | Add photo (camera or library); tag top-left (Roof, Meter cabinet, Heating, Space, Other), × to remove; “still missing” hint; Back / Next |
| 3 | Voice memo | `/surveys/:id/memo` | Record up to 30 s, play, re-record. After recording the audio is sent to the back end for speech-to-text and the transcript fills an editable notes box → Generate survey |
| 4 | Processing | `/surveys/:id/processing` | Progress per section, shows the photo or memo snippet being read right now |
| 5 | Review survey | `/surveys/:id/review` | Flags on top (tap jumps to the field), fields by section with value + High/Medium/Low, tap for evidence, edit or confirm; Save draft (back to the list as In progress) or Submit (disabled until every open item is resolved; “N items left” jumps to the first) |
| 6 | Resolve flag | sheet on page 5 | What is missing and why; add a photo or say it (re-runs only that section), or mark Not available with a reason |
| 7 | Submitted | `/surveys/:id/done` | Confirmation, summary (fields completed, checked, not available) → New site visit |

Mock data: Weber family (today, not started; skip the meter photo to see “Main fuse not photographed”), Kaya household and Okafor & Lind (plan-ready). Reset with `?reset=1`.

## Tech stack

- Next.js 16 (App Router) + TypeScript, React 19
- Tailwind CSS v4, shadcn/ui-style components in `src/components/ui` (hand-written, same API style)
- TanStack Query for server state, Zustand for local UI state (capture draft, open sheets)
- Zod for the API contract → OpenAPI via `@asteasolutions/zod-to-openapi`
- MSW 3 for mocking in the browser
- Native `<input type="file" capture="environment">` for photos, `MediaRecorder` for the voice memo

## Back end handoff

### 1. The contract

- **Schemas:** [`src/contract/schemas.ts`](src/contract/schemas.ts) — `Survey`, `FieldValue` (value + `evidence[]` + `confidence`), `Flag`, `ProcessingStatus`, `AccuracyReport`, request bodies.
- **Routes + typed client:** [`src/contract/api.ts`](src/contract/api.ts) — the only place the UI calls `fetch`. Responses are validated with Zod, so a shape mismatch shows up as a clear console error (`[contract] … returned an unexpected shape`).
- **OpenAPI:** [`docs/openapi.json`](docs/openapi.json) (regenerate with `npm run openapi` after changing a schema).
- **Reference implementation:** [`src/mocks/handlers.ts`](src/mocks/handlers.ts) shows the exact behaviour expected for every route, including status transitions.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/template` | Default survey template |
| GET | `/api/surveys` | `SurveySummary[]` |
| POST | `/api/surveys` | `{address, customerName, templateId?}` → `Survey` (`status: capturing`) |
| GET | `/api/surveys/:id` | Full `Survey` |
| POST | `/api/surveys/:id/photos` | multipart `file`, `section?` → `Photo` |
| PATCH | `/api/surveys/:id/photos/:photoId` | `{section}` re-tag a photo |
| DELETE | `/api/surveys/:id/photos/:photoId` | remove a photo → `{ok: true}` |
| POST | `/api/surveys/:id/transcribe` | multipart `audio` (webm on Chrome, mp4 on iPhone Safari) → `{transcript, language}`. Synchronous, a few seconds for 30 s. Does not save anything; the front end puts the text in the editable notes. Used on the memo page and in “Say it instead” on a flag |
| POST | `/api/surveys/:id/memo` | multipart `audio?`, `durationSec?`, `notes?` → `Memo` |
| POST | `/api/surveys/:id/generate` | Start AI job → `202 ProcessingStatus`; survey goes to `processing` |
| GET | `/api/surveys/:id/status` | Polled every 700 ms until `stage: done`; then survey must be `review` with `fields` + `flags`. Includes `sections[]` (pending/running/done) and `current` (photo or memo being read) |
| PATCH | `/api/surveys/:id/fields/:key` | `{value, status: confirmed\|edited\|not_available}`; also resolves open flags on that field |
| POST | `/api/surveys/:id/flags/:flagId/resolve` | `{resolution, photoId?, note?}`; `added_evidence` re-runs that section → updated `Survey` |
| POST | `/api/surveys/:id/submit` | → `Survey` (`submitted`) |
| GET | `/api/surveys/:id/accuracy` | `AccuracyReport` for judging (no UI page); `404` when there is no installer survey for the home |

Rules the UI relies on:

- `Evidence.photoId` must point at a photo in `survey.photos`. `box` is a normalised crop (0–1) drawn on top of the photo.
- `confidence` is `high | medium | low`; `score` is the raw 0–1 number (shown in the field sheet).
- A section with no photo should produce a `missing` flag with `action: add_photo` (e.g. “Main fuse not photographed”). Photo vs. memo disagreements are `conflict` flags tied to a `fieldKey`.
- Flags tied to a `fieldKey` open the field sheet; flags without one open the add-photo / add-note sheet.
- Every flag carries a `reason` (why the planner needs it). `not_available` needs a `note` with the reason; it comes back as `resolutionNote`.
- Submit always works; with open flags the UI asks first.

#### Ask for the FastAPI back end: transcription

The front end never calls a speech-to-text service itself (no keys in the browser). In the FastAPI contract this maps to:

1. `POST /api/homes/{home_id}/assets` with the audio file (already in the contract), which returns an asset with `kind: "audio"`.
2. **New:** `POST /api/assets/{asset_id}/transcript` → `200 {"asset_id": "...", "transcript": "...", "language": "en"}`. Run the same speech step the pipeline uses in `speech_extraction` (e.g. Whisper), and store the result so the pipeline can reuse it instead of transcribing twice. Errors use the standard `{"error": {"code", "message"}}`.

The pipeline should treat the memo notes the installer saves (the edited transcript) as the source of truth over the raw transcript.

#### Ask for the FastAPI back end: memo vs photo conflicts (wildcard)

When what was said and what was photographed disagree, return the field with status `conflicting` (front end: an open flag with `kind: "conflict"` and the `fieldKey`), and put **what each source says** on its evidence item as `value` (photo evidence → the value read from the photo, memo evidence → the value heard in the memo). The review page shows both side by side with “Use this”, or the installer types the right value. A conflict counts as an open item and blocks Submit until it is settled. Demo home: **Schmidt family** (memo says 80 A and a heat pump, photos show 63 A and a gas boiler).

#### Ask for the FastAPI back end: draft vs submitted

The review page has **Save draft** and **Submit**. Every edit is already saved as it happens, so Save draft only leaves the page; the home list then shows the visit as **In progress** with “N items left”. Only Submit makes it **Plan-ready**.

1. Keep a home in a draft state after the pipeline finishes (front end: `status: "review"`). Field edits (`PATCH`) and flag resolutions keep it a draft. Only `POST .../submit` moves it to submitted (front end: `status: "submitted"` → Plan-ready).
2. `GET /api/homes` (front end: `GET /api/surveys`) returns per home: `status` and `open_items` (front end: `openItems`). Open items = open flags + fields that are still AI-only with low confidence or no value. The front end computes the same rule in `src/lib/open-items.ts`.
3. `POST .../submit` returns `409 {"error": {"code": "OPEN_ITEMS", ...}}` while `open_items > 0`. The Submit button is disabled in that case anyway.

### 2. Switching from mocks to the real API

```bash
# .env.local
NEXT_PUBLIC_API_MOCKING=disabled
NEXT_PUBLIC_API_BASE_URL=https://your-api.example.com   # or leave empty for same-origin /api
```

That's it: `src/app/providers.tsx` skips starting MSW, and `src/contract/api.ts` prefixes every route with the base URL. If the API is on another origin, allow CORS for the front-end origin (multipart uploads included). Delete `src/mocks/` and `public/mockServiceWorker.js` once you no longer need the demo.

### 3. Wildcard-ready: fields are config

Every section and field on every screen is rendered from `survey.template` (see [`src/contract/templates.ts`](src/contract/templates.ts)). A new kind of home with different fields only needs a new template returned in the survey: `core-v2-wallbox` adds a *Wallbox* section and three fields with zero screen changes (create a survey with `templateId: "core-v2-wallbox"`). Field types: `text`, `number` (with `unit`), `enum` (with `options`), `boolean`.

## Project layout

```
src/
  app/                 routes (see table above)
  components/          shell, evidence viewer, confidence badges, capture + review pieces
  components/ui/       button, card, badge, input, sheet, progress
  contract/            ← shared with the back end: schemas, api client, templates
  lib/                 TanStack Query hooks, route helpers, utils
  mocks/               ← delete when the API is live: MSW handlers, fake copilot, sample homes
  stores/              Zustand stores
public/samples/        sample site photos used by the mock
docs/openapi.json      generated contract
```
