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
    pluggy_webhook_secret: str = ""
    pluggy_webhook_tolerance_seconds: int = 300
    pluggy_include_sandbox: bool = True

    llm_request_timeout_seconds: float = 60.0
    llm_keys_encryption_key: str = ""
    llm_allow_private_base_urls: bool = False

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

    guardrail_enabled: bool = True
    guardrail_service_url: str = "http://guardrails:8001"
    guardrail_timeout_seconds: float = 0.5
    guardrail_max_message_chars: int = 2000
    guardrail_injection_threshold: float = 0.72
    guardrail_rate_limit_per_minute: int = 15
    guardrail_max_daily_runs_per_user: int = 200
    guardrail_max_daily_cost_usd_per_user: float = 1.0
    guardrail_max_transaction_cents: int = 100_000_000
    guardrail_max_writes_per_turn: int = 3

    log_level: str = "INFO"
    log_format: str = "json"
    log_file_path: str = ""
    log_max_bytes: int = 20_000_000
    log_backup_count: int = 5
    agent_trace_enabled: bool = True
    agent_trace_capture_content: bool = True
    agent_trace_max_chars: int = 2000
    agent_trace_retention_days: int = 30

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
