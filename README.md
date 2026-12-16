# Site Visit Copilot — front end

From site visit photos and a 30-second voice memo to a plan-ready home. Built for the Reonic × Sync Night hackathon.

The whole front end runs **today, without a back end**: every API call is answered by a mock layer (MSW) in the browser. The back end replaces the mock by implementing the contract below. No screen code needs to change.

```bash
npm install
npm run dev          # http://localhost:3000
# add ?reset=1 to any URL to reset the demo data
```

## Screens and user flows

| # | Flow | Route | Who |
|---|------|-------|-----|
| 1 | Start a site visit | `/` → `/new` | Installer (mobile) |
| 2 | Capture photos + voice memo / notes | `/surveys/:id/capture` | Installer |
| 3 | AI processing (polls status) | `/surveys/:id/processing` | System |
| 4 | Review draft: value, confidence, evidence per field; flags on top | `/surveys/:id/review` | Installer |
| 5 | Resolve flags (add photo / note → re-run section, or mark N/A), edit or confirm fields | sheets on the review screen | Installer |
| 6 | Submit to planning | `/surveys/:id/done` | Installer |
| 7 | Plan from the survey: source photos and transcript next to the structured record | `/planner`, `/planner/:id` | Planner (desktop) |
| 8 | Accuracy vs. the installer's real survey | `/accuracy/:id` | Demo / judging |

Sample homes in the mock: **Lindenstraße 12** (needs review, meter photo missing → “Main fuse not photographed”), **Kastanienallee 88** (has an extra *Wallbox* section, see “Wildcard” below), **Am Hang 4** (submitted; use it for the planner and accuracy pages).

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
| POST | `/api/surveys/:id/memo` | multipart `audio?`, `durationSec?`, `notes?` → `Memo` |
| POST | `/api/surveys/:id/generate` | Start AI job → `202 ProcessingStatus`; survey goes to `processing` |
| GET | `/api/surveys/:id/status` | Polled every 700 ms until `stage: done`; then survey must be `review` with `fields` + `flags` |
| PATCH | `/api/surveys/:id/fields/:key` | `{value, status: confirmed\|edited\|not_available}`; also resolves open flags on that field |
| POST | `/api/surveys/:id/flags/:flagId/resolve` | `{resolution, photoId?, note?}`; `added_evidence` re-runs that section → updated `Survey` |
| POST | `/api/surveys/:id/submit` | → `Survey` (`submitted`) |
| GET | `/api/surveys/:id/accuracy` | `AccuracyReport`; `404` when there is no installer survey for the home |

Rules the UI relies on:

- `Evidence.photoId` must point at a photo in `survey.photos`. `box` is a normalised crop (0–1) drawn on top of the photo.
- `confidence` is `high | medium | low`; `score` is the raw 0–1 number (shown in the field sheet).
- A section with no photo should produce a `missing` flag with `action: add_photo` (e.g. “Main fuse not photographed”). Photo vs. memo disagreements are `conflict` flags tied to a `fieldKey`.
- Flags tied to a `fieldKey` open the field sheet; flags without one open the add-photo / add-note sheet.
- Submit is enabled only when no flag is open.

### 2. Switching from mocks to the real API

```bash
# .env.local
NEXT_PUBLIC_API_MOCKING=disabled
NEXT_PUBLIC_API_BASE_URL=https://your-api.example.com   # or leave empty for same-origin /api
```

That's it: `src/app/providers.tsx` skips starting MSW, and `src/contract/api.ts` prefixes every route with the base URL. If the API is on another origin, allow CORS for the front-end origin (multipart uploads included). Delete `src/mocks/` and `public/mockServiceWorker.js` once you no longer need the demo.

### 3. Wildcard-ready: fields are config

Every section and field on every screen is rendered from `survey.template` (see [`src/contract/templates.ts`](src/contract/templates.ts)). A new kind of home with different fields only needs a new template returned in the survey: `core-v2-wallbox` adds a *Wallbox* section and three fields with zero screen changes (open Kastanienallee 88). Field types: `text`, `number` (with `unit`), `enum` (with `options`), `boolean`.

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
