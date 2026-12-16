import asyncio
import logging
import secrets
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form, Header, Query, Request, UploadFile

from app.config import Settings
from app.evaluation.metrics import evaluate, load_ground_truth, parse_ground_truth
from app.errors import AppError, InvalidInputError, NotFoundError, UnauthorizedError, UpstreamError
from app.models.contracts import (
    AssetOut,
    AssetsCreated,
    ErrorResponse,
    HomeCreate,
    HomeOut,
    EvaluationRequest,
    PipelineRunOut,
    RunCreate,
    SignedUrl,
    SurveyResult,
    SurveySchema,
)
from app.pipeline.ingestion import ValidatedAsset, validate_notes, validate_upload
from app.services.repository import Repository
from app.services.storage import Storage, build_path
from app.services.survey_schema import schema_for

log = logging.getLogger(__name__)


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_repo(request: Request) -> Repository:
    return request.app.state.repo


def get_storage(request: Request) -> Storage:
    return request.app.state.storage


async def require_api_key(
    x_api_key: str | None = Header(default=None), settings: Settings = Depends(get_app_settings)
) -> None:
    if not x_api_key or not secrets.compare_digest(x_api_key.encode(), settings.api_key.encode()):
        raise UnauthorizedError("Missing or invalid API key")


# Unauthenticated: liveness/readiness only, no data.
public = APIRouter(tags=["health"])
api = APIRouter(
    prefix="/api",
    dependencies=[Depends(require_api_key)],
    responses={401: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
)


@public.get("/health")
async def health() -> dict:
    """Process health. Does not touch dependencies."""
    return {"status": "ok"}


@public.get("/health/ready", responses={502: {"model": ErrorResponse}})
async def ready(repo: Repository = Depends(get_repo)) -> dict:
    """Readiness: verifies database connectivity."""
    await repo.ping()
    return {"status": "ok", "database": "ok"}


@api.get("/survey-schema")
async def survey_schema(settings: Settings = Depends(get_app_settings)) -> SurveySchema:
    return schema_for(settings)


@api.post("/homes", status_code=201, response_model=HomeOut, response_model_exclude={"status", "open_items"})
async def create_home(body: HomeCreate, repo: Repository = Depends(get_repo)) -> HomeOut:
    row = await repo.create_home(body.label, body.metadata)
    log.info("home created id=%s", row["id"])
    return HomeOut.model_validate(row)


@api.post("/homes/{home_id}/assets", status_code=201, responses={404: {"model": ErrorResponse}})
async def upload_assets(
    home_id: UUID,
    files: list[UploadFile] = File(default=[]),
    notes: str | None = Form(default=None),
    repo: Repository = Depends(get_repo),
    storage: Storage = Depends(get_storage),
    settings: Settings = Depends(get_app_settings),
) -> AssetsCreated:
    """Upload photos and/or a voice memo (multipart `files`) and/or typed `notes`."""
    if await repo.get_home(home_id) is None:
        raise NotFoundError("Home not found")
    if len(files) > settings.max_assets_per_request:
        raise InvalidInputError(f"At most {settings.max_assets_per_request} files per request", code="too_many_files")

    validated: list[ValidatedAsset] = [await validate_upload(f, settings.max_upload_bytes) for f in files]
    if (note := validate_notes(notes)) is not None:
        validated.append(note)
    if not validated:
        raise InvalidInputError("Provide at least one file or notes", code="no_input")

    created: list[AssetOut] = []
    uploaded: list[tuple[UUID, str]] = []
    try:
        for v in validated:
            asset_id = uuid4()
            path = build_path(home_id, asset_id, v.filename)
            await storage.upload(path, v.data, v.mime_type)
            uploaded.append((asset_id, path))
            row = await repo.create_asset(
                {
                    "id": str(asset_id),
                    "home_id": str(home_id),
                    "kind": v.kind.value,
                    "storage_path": path,
                    "mime_type": v.mime_type,
                    "metadata": {"size_bytes": len(v.data), "original_filename": v.filename},
                }
            )
            created.append(AssetOut.model_validate(row))
    except Exception:
        await _rollback(repo, storage, uploaded)
        raise
    log.info("assets stored home=%s count=%d", home_id, len(created))
    return AssetsCreated(assets=created)


async def _rollback(repo: Repository, storage: Storage, uploaded: list[tuple[UUID, str]]) -> None:
    """Best effort cleanup so a failed request leaves no partial upload behind."""
    for asset_id, path in uploaded:
        for op in (repo.delete_asset(asset_id), storage.delete(path)):
            try:
                await op
            except Exception:
                log.warning("rollback step failed asset=%s", asset_id)


# ---------- Homes / assets (read) ----------
@api.get("/homes")
async def list_homes(repo: Repository = Depends(get_repo), settings: Settings = Depends(get_app_settings)) -> list[HomeOut]:
    """Homes with `status` and `open_items` (items the installer must resolve before submit)."""
    from app.api.frontend import overviews  # deferred: frontend.py imports this module

    homes = await repo.list_homes()
    try:
        extra = await overviews(repo, settings, homes)
    except Exception:  # the plain list must still work if the overview queries fail
        log.warning("home overview unavailable", exc_info=True)
        extra = {}
    return [HomeOut.model_validate({**h, **extra.get(h["id"], {})}) for h in homes]


@api.get("/homes/{home_id}/assets", responses={404: {"model": ErrorResponse}})
async def list_assets(home_id: UUID, repo: Repository = Depends(get_repo)) -> list[AssetOut]:
    if await repo.get_home(home_id) is None:
        raise NotFoundError("Home not found")
    return [AssetOut.model_validate(r) for r in await repo.list_assets(home_id)]


@api.get("/assets/{asset_id}/url", responses={404: {"model": ErrorResponse}})
async def asset_url(
    asset_id: UUID,
    expires_in: int = Query(default=300, ge=30, le=3600),
    repo: Repository = Depends(get_repo),
    storage: Storage = Depends(get_storage),
) -> SignedUrl:
    """Short-lived signed URL for a private asset (evidence preview)."""
    row = await repo.get_asset(asset_id)
    if row is None:
        raise NotFoundError("Asset not found")
    url = await storage.signed_url(row["storage_path"], expires_in)
    return SignedUrl(asset_id=asset_id, kind=row["kind"], mime_type=row["mime_type"], url=url, expires_in=expires_in)


# ---------- Runs ----------
async def _start_run(
    home_id: UUID, request: Request, repo: Repository, settings: Settings
) -> PipelineRunOut:
    """Shared by POST /runs and POST /homes/{id}/runs."""
    if await repo.get_home(home_id) is None:
        raise NotFoundError("Home not found")
    runner = getattr(request.app.state, "runner", None)
    if runner is None:
        raise AppError("AI provider is not configured (ANTHROPIC_API_KEY)", code="provider_not_configured", status_code=503)
    if not await repo.list_assets(home_id):
        raise InvalidInputError("Upload at least one photo or notes before starting a run", code="no_assets")
    if (active := await repo.active_run_for_home(home_id)) is not None:
        return PipelineRunOut.model_validate(active)
    try:
        row = await repo.create_run(home_id, schema_for(settings).version)
    except UpstreamError:
        # Lost a race against the one-active-run-per-home index: return the winner.
        if (active := await repo.active_run_for_home(home_id)) is not None:
            return PipelineRunOut.model_validate(active)
        raise
    _spawn(request, runner.run(UUID(row["id"]), home_id))
    log.info("run started run=%s home=%s", row["id"], home_id)
    return PipelineRunOut.model_validate(row)


def _spawn(request: Request, coro) -> None:
    task = asyncio.create_task(coro)
    request.app.state.tasks.add(task)
    task.add_done_callback(request.app.state.tasks.discard)


_RUN_ERRORS = {404: {"model": ErrorResponse}, 503: {"model": ErrorResponse}}


@api.post("/homes/{home_id}/runs", status_code=202, responses=_RUN_ERRORS)
async def start_run(
    home_id: UUID, request: Request, repo: Repository = Depends(get_repo), settings: Settings = Depends(get_app_settings)
) -> PipelineRunOut:
    """Start extraction + reconciliation. A repeated request returns the active run instead of starting another."""
    return await _start_run(home_id, request, repo, settings)


@api.post("/runs", status_code=202, responses=_RUN_ERRORS)
async def start_run_body(
    body: RunCreate, request: Request, repo: Repository = Depends(get_repo), settings: Settings = Depends(get_app_settings)
) -> PipelineRunOut:
    """Same as POST /api/homes/{home_id}/runs, with `home_id` in the JSON body."""
    return await _start_run(body.home_id, request, repo, settings)


@api.get("/runs/{run_id}", responses={404: {"model": ErrorResponse}})
async def get_run(run_id: UUID, repo: Repository = Depends(get_repo)) -> PipelineRunOut:
    row = await repo.get_run(run_id)
    if row is None:
        raise NotFoundError("Run not found")
    out = PipelineRunOut.model_validate(row)
    if (s := await repo.get_survey_by_run(run_id)) is not None:
        out.survey = SurveyResult.model_validate(s["result"])
    return out


@api.post("/runs/{run_id}/reconcile", status_code=202, responses={**_RUN_ERRORS, 409: {"model": ErrorResponse}})
async def reconcile_again(run_id: UUID, request: Request, repo: Repository = Depends(get_repo)) -> PipelineRunOut:
    """Re-run reconciliation and validation from stored observations (no vision calls), e.g. after a schema change."""
    row = await repo.get_run(run_id)
    if row is None:
        raise NotFoundError("Run not found")
    runner = getattr(request.app.state, "runner", None)
    if runner is None:
        raise AppError("AI provider is not configured (ANTHROPIC_API_KEY)", code="provider_not_configured", status_code=503)
    if row["status"] in ("queued", "running") or await repo.active_run_for_home(UUID(row["home_id"])):
        raise AppError("A run is already active for this home", code="run_active", status_code=409)
    if not row.get("observations"):
        raise InvalidInputError("Run has no stored observations to reconcile", code="no_observations")
    _spawn(request, runner.reconcile_run(run_id))
    return PipelineRunOut.model_validate({**row, "status": "running", "stage": "reconciling"})


@api.get("/homes/{home_id}/survey", responses={404: {"model": ErrorResponse}})
async def get_survey(
    home_id: UUID, repo: Repository = Depends(get_repo), settings: Settings = Depends(get_app_settings)
) -> SurveyResult:
    """Latest completed or partial survey, with installer reviews applied.

    The AI output is unchanged. Reviewed fields carry `review_status`/`review_note`, and `metrics.conflicting_fields`
    and `open_items` reflect the current review state.
    """
    from app.api.frontend import review_overlay  # deferred: frontend.py imports this module

    home = await repo.get_home(home_id)
    if home is None:
        raise NotFoundError("Home not found")
    row = await repo.get_latest_survey(home_id)
    if row is None:
        raise NotFoundError("No survey available yet", code="survey_not_ready")
    return SurveyResult.model_validate(review_overlay(row["result"], home.get("metadata") or {}, settings))


# ---------- Evaluation (ground truth is used only here, never by the pipeline) ----------
async def _evaluate(run_id: UUID, repo: Repository, settings: Settings, truth: dict | None) -> dict:
    run = await repo.get_run(run_id)
    if run is None:
        raise NotFoundError("Run not found")
    s = await repo.get_survey_by_run(run_id)
    if s is None:
        return {"available": False, "reason": "Run has no survey yet; nothing to evaluate."}
    latency = (run.get("metrics") or {}).get("total_seconds")
    if truth is None:
        truth = load_ground_truth(settings.ground_truth_dir, run["home_id"])
    result = evaluate(s["result"], truth, latency)
    if result.get("available"):
        await repo.save_evaluation(run_id, {k: result[k] for k in ("field_accuracy", "coverage", "counts", "latency_seconds")}, result)
    return result


@api.get("/runs/{run_id}/evaluation", responses={404: {"model": ErrorResponse}})
async def get_evaluation(
    run_id: UUID, repo: Repository = Depends(get_repo), settings: Settings = Depends(get_app_settings)
) -> dict:
    """Stored evaluation, or one computed from GROUND_TRUTH_DIR. Returns `available: false` when no ground truth exists."""
    stored = await repo.get_evaluation(run_id)
    if stored is not None:
        return stored["details"]
    return await _evaluate(run_id, repo, settings, None)


@api.post("/runs/{run_id}/evaluation", responses={404: {"model": ErrorResponse}, 422: {"model": ErrorResponse}})
async def post_evaluation(
    run_id: UUID, body: EvaluationRequest, repo: Repository = Depends(get_repo), settings: Settings = Depends(get_app_settings)
) -> dict:
    """Evaluate against supplied reference values: {"ground_truth": {"field": value}} or a list of {field, value}."""
    try:
        truth = parse_ground_truth(body.ground_truth)
    except ValueError as exc:
        raise InvalidInputError(str(exc), code="invalid_ground_truth") from exc
    return await _evaluate(run_id, repo, settings, truth)
