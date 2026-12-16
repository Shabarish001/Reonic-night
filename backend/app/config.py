from functools import lru_cache
from pathlib import Path
from typing import Annotated

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


_BACKEND = Path(__file__).resolve().parent.parent
# Later files win: backend/.env overrides the repo-root .env.
ENV_FILES = (_BACKEND.parent / ".env", _BACKEND / ".env")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILES, extra="ignore")

    app_env: str = "development"
    log_level: str = "INFO"
    api_key: str = ""
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:3000", "http://localhost:5173", "http://localhost:8080", "http://127.0.0.1:3000", "http://127.0.0.1:5173", "http://127.0.0.1:8080"]

    supabase_url: str = ""
    supabase_secret_key: str = ""  # new-style sb_secret_... key (preferred)
    supabase_service_role_key: str = ""  # legacy JWT service_role key
    supabase_bucket: str = "site-visits"

    # Primary AI provider: Anthropic Claude (vision + structured output).
    anthropic_api_key: str = ""
    ai_model: str = "claude-sonnet-5-5"
    ai_timeout_seconds: float = Field(default=120, gt=0)
    ai_max_retries: int = Field(default=1, ge=0, le=3)  # SPEC: at most once by default
    ai_max_output_tokens: int = Field(default=4096, gt=0)
    reconcile_max_output_tokens: int = Field(default=12000, gt=0)
    ground_truth_dir: str = ""  # optional dir of {home_id}.json reference surveys; used only by evaluation
    extraction_concurrency: int = Field(default=4, gt=0, le=16)
    image_max_side_px: int = Field(default=1568, ge=256)
    # Separate speech adapter (Whisper via OpenAI). Optional: only needed for audio memos.
    openai_api_key: str = ""
    whisper_model: str = "whisper-1"

    max_upload_bytes: int = Field(default=15 * 1024 * 1024, gt=0)
    max_assets_per_request: int = Field(default=12, gt=0)
    survey_schema_path: str = ""  # empty = bundled app/schemas/site_survey.json

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v):
        if isinstance(v, str):
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    @field_validator("supabase_url")
    @classmethod
    def _strip_url(cls, v: str) -> str:
        return v.strip().rstrip("/")

    @property
    def server_key(self) -> str:
        return (self.supabase_secret_key or self.supabase_service_role_key).strip()

    def config_errors(self) -> list[str]:
        """Return human-readable problems that make the server unable to run."""
        errors = []
        if not self.api_key or self.api_key == "change-me":
            errors.append("API_KEY must be set to a non-default secret")
        if not self.supabase_url.startswith(("http://", "https://")):
            errors.append("SUPABASE_URL must be an http(s) URL")
        if not self.server_key:
            errors.append("SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY) is required")
        elif self.server_key.startswith("sb_publishable_"):
            errors.append("Supabase publishable key cannot be used server-side; use the secret key")
        if "*" in self.cors_origins:
            errors.append("CORS_ORIGINS must list explicit origins, not '*'")
        return errors


@lru_cache
def get_settings() -> Settings:
    return Settings()





