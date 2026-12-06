from datetime import date, datetime
from zoneinfo import ZoneInfo

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    postgres_db: str = "emcache"
    postgres_user: str = "dev_user"
    postgres_password: str = "dev_secret_password"
    postgres_host: str = "127.0.0.1"
    postgres_port: int = 5432

    pluggy_client_id: str = ""
    pluggy_client_secret: str = ""
    pluggy_base_url: str = "https://api.pluggy.ai"
    pluggy_webhook_url: str = ""
    pluggy_include_sandbox: bool = True

    llm_provider: str = "openai"
    llm_api_key: str = ""
    llm_base_url: str = "https://api.openai.com/v1"
    llm_model: str = "gpt-4o-mini"
    transcription_model: str = "whisper-1"
    vision_model: str = "gpt-4o-mini"

    llm_fallback_provider: str = "openai"
    llm_fallback_api_key: str = ""
    llm_fallback_base_url: str = "https://api.openai.com/v1"
    llm_fallback_model: str = "gpt-4o-mini"
    llm_fallback_vision_model: str = "gpt-4o-mini"
    llm_fallback_transcription_model: str = "whisper-1"
    llm_request_timeout_seconds: float = 60.0
    llm_keys_encryption_key: str = ""

    elevenlabs_api_key: str = ""
    elevenlabs_base_url: str = "https://api.elevenlabs.io/v1"
    elevenlabs_transcription_model: str = "scribe_v1"

    telegram_bot_token: str = ""
    telegram_webhook_secret: str = ""

    auth_secret_key: str = ""
    auth_access_token_minutes: int = 30
    auth_refresh_token_days: int = 7
    auth_exchange_token_minutes: int = 10
    auth_cookie_secure: bool = False
    auth_email_code_minutes: int = 10
    auth_email_code_max_attempts: int = 5
    auth_email_resend_cooldown_seconds: int = 60
    public_app_url: str = ""
    cors_allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_use_tls: bool = True
    smtp_use_ssl: bool = False

    app_timezone: str = "America/Sao_Paulo"

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.cors_allowed_origins.split(",") if o.strip()]

    @property
    def database_url(self) -> str:
        return (
            f"postgresql://{self.postgres_user}:{self.postgres_password}"
            f"@{self.postgres_host}:{self.postgres_port}/{self.postgres_db}"
        )


settings = Settings()


def local_today() -> date:
    """Return the current calendar date in the configured application timezone."""
    return datetime.now(ZoneInfo(settings.app_timezone)).date()
