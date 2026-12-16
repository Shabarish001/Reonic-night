import asyncio
import os
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.frontend import frontend
from app.api.routes import api, public
from app.config import Settings, get_settings
from app.errors import register_error_handlers
from app.pipeline.orchestrator import ExtractionRunner
from app.providers.multimodal import ClaudeProvider
from app.providers.whisper import WhisperProvider
from app.logging_config import setup_logging
from app.services.repository import SupabaseRepository
from app.services.storage import SupabaseStorage
from app.services.supabase import SupabaseClient
from app.services.survey_schema import schema_for

log = logging.getLogger(__name__)


def create_app(settings: Settings | None = None, *, repo=None, storage=None, provider=None, speech=None) -> FastAPI:
    """App factory. Tests inject `repo`/`storage`/`provider`/`speech`; production builds real ones."""
    settings = settings or get_settings()
    setup_logging(settings.log_level)

    def make_runner(app: FastAPI, schema) -> list:
        """Build the extraction runner; returns closables owned by this app."""
        owned: list = []
        prov = provider
        if prov is None and settings.anthropic_api_key:
            prov = ClaudeProvider(settings)
            owned.append(prov)
        spch = speech
        if spch is None and settings.openai_api_key:
            spch = WhisperProvider(settings)
            owned.append(spch)
        app.state.speech = spch
        if prov is None:
            log.warning("ANTHROPIC_API_KEY not set: run endpoints will return 503")
            app.state.runner = None
        else:
            app.state.runner = ExtractionRunner(app.state.repo, app.state.storage, prov, spch, settings, schema)
        return owned

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        errors = settings.config_errors()
        if errors and not (repo and storage):
            raise RuntimeError("Invalid configuration: " + "; ".join(errors))
        schema = schema_for(settings)  # fail fast on a broken schema file
        client = None
        if not (repo and storage):
            client = SupabaseClient(settings)
            app.state.repo = SupabaseRepository(client)
            app.state.storage = SupabaseStorage(client)
            # On serverless hosts (Vercel) a new instance starts while another may still be running a pipeline,
            # so "interrupted runs" can't be detected at startup there.
            stale = 0 if os.environ.get("VERCEL") else await app.state.repo.fail_stale_runs()
            if stale:
                log.warning("marked %d interrupted runs as failed after restart", stale)
        owned = [] if (repo and storage) else make_runner(app, schema)
        log.info("started env=%s schema=%s", settings.app_env, schema.version)
        yield
        for t in list(app.state.tasks):
            t.cancel()
        if app.state.tasks:
            await asyncio.gather(*app.state.tasks, return_exceptions=True)
        for o in owned:
            await o.aclose()
        if client:
            await client.aclose()

    app = FastAPI(title="Site Visit Copilot API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.tasks = set()
    app.state.runner = None
    app.state.speech = None
    if repo and storage:
        app.state.repo, app.state.storage = repo, storage
        make_runner(app, schema_for(settings))

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["X-API-Key", "Content-Type"],
    )
    register_error_handlers(app)
    app.include_router(public)
    app.include_router(api)
    app.include_router(frontend)
    return app


app = create_app()


