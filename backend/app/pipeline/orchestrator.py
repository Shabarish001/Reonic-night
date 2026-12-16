"""Full pipeline: ingest -> parallel extraction -> context -> Claude reconciliation -> validation -> persistence.

Status is `completed` (no failures), `partial` (some inputs or stages failed, survey still saved) or
`failed` (nothing usable). Observations are persisted before reconciliation so it can be repeated.
"""
import asyncio
import logging
import time
from datetime import datetime, timezone
from uuid import UUID

from app.config import Settings
from app.models.contracts import (
    AssetKind,
    FieldStatus,
    Flag,
    FlagSeverity,
    Observation,
    Readiness,
    RunMetrics,
    RunStatus,
    SurveyResult,
    SurveySchema,
)
from app.pipeline.context import build_context
from app.pipeline.reconcile import reconcile
from app.pipeline.validate import validate_survey
from app.pipeline.speech import process_audio
from app.pipeline.vision import AssetOutcome, extract_image, extract_text
from app.providers.base import ProviderError, SpeechProvider, StructuredProvider
from app.services.repository import Repository
from app.services.storage import Storage

log = logging.getLogger(__name__)
STAGE_DONE = "survey_complete"


class ExtractionRunner:
    def __init__(
        self,
        repo: Repository,
        storage: Storage,
        provider: StructuredProvider,
        speech: SpeechProvider | None,
        settings: Settings,
        schema: SurveySchema,
    ):
        self.repo, self.storage, self.provider, self.speech = repo, storage, provider, speech
        self.settings, self.schema = settings, schema

    async def run(self, run_id: UUID, home_id: UUID) -> None:
        """Execute a queued run end to end. Never raises; always leaves the run in a terminal state."""
        t0 = time.monotonic()
        outcomes: list[AssetOutcome] = []
        stage_seconds: dict[str, float] = {}
        try:
            await self.repo.update_run(run_id, {"status": "running", "stage": "loading_assets"})
            assets = await self.repo.list_assets(home_id)
            if not assets:
                await self._finish_failed(run_id, home_id, outcomes, t0, stage_seconds,
                                          [{"code": "no_assets", "message": "Home has no assets"}], [])
                return
            await self.repo.update_run(run_id, {"stage": "extracting"})
            t = time.monotonic()
            sem = asyncio.Semaphore(self.settings.extraction_concurrency)
            outcomes.extend(await asyncio.gather(*(self._one(sem, a, run_id, home_id) for a in assets)))
            stage_seconds["extracting"] = round(time.monotonic() - t, 3)
            warnings = self._input_warnings(assets)
            for o in outcomes:
                if o.ok and o.image_quality == "unusable":
                    o.ok, o.error_code, o.error_message = False, "unusable_image", "; ".join(o.issues) or "Photo is unusable"
            errors = [
                {"asset_id": str(o.asset_id), "kind": o.kind, "code": o.error_code, "message": o.error_message}
                for o in outcomes
                if not o.ok
            ]
            observations = [o for out in outcomes for o in out.observations]
            ctx = build_context(home_id, run_id, observations)
            metrics = self._extraction_metrics(outcomes, ctx, warnings, stage_seconds)
            if not ctx.observations:
                await self._finish_failed(run_id, home_id, outcomes, t0, stage_seconds, errors, warnings)
                return
            # Persist observations first so reconciliation can be repeated without re-running vision.
            await self.repo.update_run(
                run_id,
                {
                    "stage": "reconciling",
                    "observations": [o.model_dump(mode="json") for o in ctx.observations],
                    "errors": errors,
                    "metrics": metrics,
                },
            )
            await self._reconcile_and_persist(run_id, home_id, ctx, errors, metrics, t0)
        except asyncio.CancelledError:
            await self._safe_fail(run_id, home_id, outcomes, t0, stage_seconds, "cancelled", "Run cancelled")
            raise
        except Exception as exc:  # last-resort guard: preserve partial results
            log.exception("run crashed run=%s", run_id)
            await self._safe_fail(run_id, home_id, outcomes, t0, stage_seconds, "internal_error", type(exc).__name__)

    async def reconcile_run(self, run_id: UUID) -> None:
        """Repeat reconciliation + validation from persisted observations (no vision calls)."""
        t0 = time.monotonic()
        try:
            row = await self.repo.get_run(run_id)
            if row is None:
                return
            home_id = UUID(row["home_id"])
            obs = [Observation.model_validate(o) for o in row.get("observations") or []]
            ctx = build_context(home_id, run_id, [o for o in obs if o.run_id == run_id])
            base_errors = [e for e in (row.get("errors") or []) if e.get("code") not in ("reconciliation_failed", "internal_error")]
            metrics = dict(row.get("metrics") or {})
            await self.repo.update_run(run_id, {"status": "running", "stage": "reconciling", "completed_at": None})
            if not ctx.observations:
                await self._finish_failed(run_id, home_id, [], t0, {}, base_errors, [])
                return
            await self._reconcile_and_persist(run_id, home_id, ctx, base_errors, metrics, t0)
        except Exception as exc:
            log.exception("reconcile crashed run=%s", run_id)
            try:
                await self.repo.update_run(run_id, {"status": "failed", "stage": "failed",
                                                    "errors": [{"code": "internal_error", "message": type(exc).__name__}]})
            except Exception:
                log.error("could not persist failure state run=%s", run_id)

    async def _reconcile_and_persist(self, run_id, home_id, ctx, errors: list[dict], metrics: dict, t0: float) -> None:
        stage_seconds = dict(metrics.get("stage_seconds") or {})
        errors = list(errors)
        notes = [f'{w["message"]}' for w in metrics.get("warnings", [])]
        notes += [f'An input asset ({e.get("kind")}) could not be used: {e.get("code")}' for e in errors if e.get("kind")]

        t = time.monotonic()
        recon, usage = None, None
        try:
            res = await reconcile(self.provider, self.schema, ctx, notes, self.settings.reconcile_max_output_tokens)
            recon, usage = res.value, res.usage
        except ProviderError as exc:
            errors.append({"code": "reconciliation_failed", "message": f"{exc.kind}: {exc.message}"})
        stage_seconds["reconciling"] = round(time.monotonic() - t, 3)

        t = time.monotonic()
        await self.repo.update_run(run_id, {"stage": "validating"})
        fields, flags = validate_survey(recon, ctx, self.schema)
        provisional = not self.schema.fields
        if provisional:
            flags.append(Flag(code="provisional_schema", severity=FlagSeverity.info,
                              message="No installer survey schema is configured; fields were generated from observations and are provisional"))
        for w in metrics.get("warnings", []):
            flags.append(Flag(code=w["code"], message=w["message"], severity=FlagSeverity.warning))
        for e in errors:
            flags.append(Flag(code=e.get("code") or "error", message=f'{e.get("kind", "pipeline")}: {e.get("message")}', severity=FlagSeverity.warning))
        stage_seconds["validating"] = round(time.monotonic() - t, 3)

        status = RunStatus.partial if errors else RunStatus.completed
        counts: dict[str, int] = {}
        for f in fields:
            counts[f.status.value] = counts.get(f.status.value, 0) + 1
        needs_info = (
            provisional or bool(errors)
            or any(f.status in (FieldStatus.missing, FieldStatus.uncertain, FieldStatus.conflicting) for f in fields)
            or any(fl.severity == FlagSeverity.blocking for fl in flags)
        )
        rec_tokens = {"input_tokens": usage.input_tokens, "output_tokens": usage.output_tokens, "attempts": usage.attempts} if usage else {}
        total = round(time.monotonic() - t0, 3)
        metrics = {
            **metrics,
            "phase": "full_pipeline",
            "model": self.settings.ai_model,
            "schema_version": self.schema.version,
            "concurrency": self.settings.extraction_concurrency,
            "total_seconds": total,
            "stage_seconds": stage_seconds,
            "field_counts": counts,
            "conflicting_fields": counts.get("conflicting", 0),
            "reconcile": {"ok": recon is not None, **rec_tokens},
            "input_tokens": metrics.get("input_tokens", 0) + (usage.input_tokens if usage else 0),
            "output_tokens": metrics.get("output_tokens", 0) + (usage.output_tokens if usage else 0),
        }
        survey = SurveyResult(
            home_id=home_id, run_id=run_id, schema_version=self.schema.version, provisional=provisional,
            status=status, readiness=Readiness.needs_information if needs_info else Readiness.ready_for_review,
            fields=fields, flags=flags,
            metrics=RunMetrics(total_seconds=total, stage_seconds=stage_seconds, **{k: v for k, v in metrics.items() if k not in ("total_seconds", "stage_seconds")}),
        )
        t = time.monotonic()
        await self.repo.update_run(run_id, {"stage": "persisting"})
        await self.repo.save_survey(run_id, home_id, self.schema.version, survey.model_dump(mode="json"))
        stage_seconds["persisting"] = round(time.monotonic() - t, 3)
        metrics["stage_seconds"] = stage_seconds
        await self.repo.update_run(
            run_id,
            {
                "status": status.value,
                "stage": STAGE_DONE,
                "schema_version": self.schema.version,
                "errors": errors,
                "metrics": metrics,
                "completed_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        log.info("run finished run=%s status=%s fields=%d seconds=%.2f", run_id, status.value, len(fields), total)

    @staticmethod
    def _extraction_metrics(outcomes, ctx, warnings, stage_seconds) -> dict:
        return {
            "phase": "extraction_only",
            "stage_seconds": stage_seconds,
            "assets_total": len(outcomes),
            "assets_ok": sum(o.ok for o in outcomes),
            "observation_count": len(ctx.observations),
            "rejected_observations": ctx.rejected,
            "input_tokens": sum(o.usage.input_tokens for o in outcomes),
            "output_tokens": sum(o.usage.output_tokens for o in outcomes),
            "warnings": warnings,
            "assets": [
                {
                    "asset_id": str(o.asset_id), "kind": o.kind, "ok": o.ok, "seconds": o.seconds,
                    "observations": len(o.observations), "image_type": o.image_type,
                    "image_quality": o.image_quality, "issues": o.issues,
                    "attempts": o.usage.attempts, "error_code": o.error_code,
                }
                for o in outcomes
            ],
        }
    async def _one(self, sem: asyncio.Semaphore, asset: dict, run_id: UUID, home_id: UUID) -> AssetOutcome:
        asset_id = UUID(asset["id"])
        kind = asset["kind"]
        started = time.monotonic()
        async with sem:
            try:
                data = await self.storage.download(asset["storage_path"])
                if kind == AssetKind.image.value:
                    out = await extract_image(
                        self.provider, home_id=home_id, run_id=run_id, asset_id=asset_id, data=data,
                        schema=self.schema, max_side=self.settings.image_max_side_px,
                    )
                elif kind == AssetKind.text.value:
                    out = await extract_text(
                        self.provider, home_id=home_id, run_id=run_id, asset_id=asset_id,
                        text=data.decode("utf-8", errors="replace"), schema=self.schema, kind="text",
                    )
                elif kind == AssetKind.audio.value:
                    meta = asset.get("metadata") or {}
                    transcript = (meta.get("live_transcript") or "").strip()
                    if meta.get("covered_by_notes"):
                        # The installer's edited transcript is stored as a text asset and extracted there.
                        out = AssetOutcome(asset_id=asset_id, kind="audio", ok=True)
                    elif transcript:
                        # Already transcribed through POST /transcribe: extract from that text, no second Whisper call.
                        out = await extract_text(
                            self.provider, home_id=home_id, run_id=run_id, asset_id=asset_id,
                            text=transcript, schema=self.schema, kind="audio",
                        )
                    else:
                        out = await process_audio(
                            self.speech, self.provider, home_id=home_id, run_id=run_id, asset_id=asset_id, data=data,
                            mime_type=asset["mime_type"], filename=meta.get("original_filename", "audio"), schema=self.schema,
                        )
                else:
                    out = AssetOutcome(asset_id=asset_id, kind=kind, error_code="unsupported_kind", error_message=kind)
            except Exception as exc:  # one asset must never sink the others
                log.warning("asset failed asset=%s type=%s", asset_id, type(exc).__name__)
                out = AssetOutcome(asset_id=asset_id, kind=kind, error_code="asset_error", error_message=type(exc).__name__)
        out.seconds = round(time.monotonic() - started, 3)
        return out

    @staticmethod
    def _input_warnings(assets: list[dict]) -> list[dict]:
        kinds = {a["kind"] for a in assets}
        warnings = []
        if AssetKind.image.value not in kinds:
            warnings.append({"code": "no_images", "message": "No photos supplied; photo-derived fields cannot be populated"})
        if not kinds & {AssetKind.audio.value, AssetKind.text.value}:
            warnings.append({"code": "no_memo", "message": "No voice memo or notes supplied; household fields will lack memo evidence"})
        return warnings

    async def _finish_failed(self, run_id, home_id, outcomes, t0, stage_seconds, errors, warnings) -> None:
        """Terminal failure with no survey. Any observations gathered are still persisted."""
        ctx = build_context(home_id, run_id, [o for out in outcomes for o in out.observations])
        metrics = self._extraction_metrics(outcomes, ctx, warnings, stage_seconds)
        metrics.update({"model": self.settings.ai_model, "schema_version": self.schema.version,
                        "total_seconds": round(time.monotonic() - t0, 3)})
        await self.repo.update_run(
            run_id,
            {
                "status": "failed", "stage": "failed",
                "observations": [o.model_dump(mode="json") for o in ctx.observations],
                "errors": errors, "metrics": metrics,
                "completed_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        log.info("run failed run=%s errors=%d", run_id, len(errors))

    async def _safe_fail(self, run_id, home_id, outcomes, t0, stage_seconds, code, message) -> None:
        try:
            await self._finish_failed(run_id, home_id, outcomes, t0, stage_seconds, [{"code": code, "message": message}], [])
        except Exception:
            log.error("could not persist failure state run=%s", run_id)


