"""Structured JSON logging, request/run correlation via contextvars, and secret redaction."""

from __future__ import annotations

import json
import logging
import re
import sys
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar, Token
from datetime import date, datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any
from uuid import UUID

from app.config import settings

request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)
run_id_var: ContextVar[str | None] = ContextVar("run_id", default=None)
session_id_var: ContextVar[str | None] = ContextVar("session_id", default=None)
channel_var: ContextVar[str | None] = ContextVar("channel", default=None)

_SENTINEL = object()

_SECRET_TEXT_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\bAIza[A-Za-z0-9_-]{30,}\b"),
    re.compile(r"\bgsk_[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\bBearer\s+[A-Za-z0-9._-]{16,}\b", re.IGNORECASE),
)

_SENSITIVE_KEY_RE = re.compile(
    r"(?:password|passwd|secret|token|api_key|apikey|authorization|encrypted_key|canary)",
    re.IGNORECASE,
)

_TOKEN_COUNTER_KEYS = frozenset(
    {"prompt_tokens", "completion_tokens", "total_tokens", "cached_tokens"}
)

_STANDARD_RECORD_ATTRS = frozenset(
    {
        "name",
        "msg",
        "args",
        "levelname",
        "levelno",
        "pathname",
        "filename",
        "module",
        "exc_info",
        "exc_text",
        "stack_info",
        "lineno",
        "funcName",
        "created",
        "msecs",
        "relativeCreated",
        "thread",
        "threadName",
        "processName",
        "process",
        "message",
        "asctime",
        "request_id",
        "run_id",
        "session_id",
        "channel",
        "taskName",
    }
)


@contextmanager
def bind_log_context(
    *,
    request_id: str | None | object = _SENTINEL,
    run_id: str | None | object = _SENTINEL,
    session_id: str | None | object = _SENTINEL,
    channel: str | None | object = _SENTINEL,
) -> Iterator[None]:
    """Temporarily bind correlation IDs to contextvars and restore previous values on exit."""
    tokens: list[tuple[ContextVar[str | None], Token[str | None]]] = []
    pairs: list[tuple[ContextVar[str | None], str | None | object]] = [
        (request_id_var, request_id),
        (run_id_var, run_id),
        (session_id_var, session_id),
        (channel_var, channel),
    ]
    for var, value in pairs:
        if value is not _SENTINEL:
            str_val = str(value) if value is not None else None
            tokens.append((var, var.set(str_val)))
    try:
        yield
    finally:
        for var, token in reversed(tokens):
            var.reset(token)


def update_log_context(
    *,
    request_id: str | None | object = _SENTINEL,
    run_id: str | None | object = _SENTINEL,
    session_id: str | None | object = _SENTINEL,
    channel: str | None | object = _SENTINEL,
) -> None:
    """Update correlation contextvars in-place (for use inside an active bind_log_context)."""
    for var, value in (
        (request_id_var, request_id),
        (run_id_var, run_id),
        (session_id_var, session_id),
        (channel_var, channel),
    ):
        if value is not _SENTINEL:
            var.set(str(value) if value is not None else None)


def _redact_string(
    text: str,
    *,
    extra_secrets: tuple[str, ...],
    max_chars: int | None,
) -> str:
    cleaned = text
    for secret in extra_secrets:
        if secret and secret in cleaned:
            cleaned = cleaned.replace(secret, "[REDACTED]")
    for pattern in _SECRET_TEXT_PATTERNS:
        cleaned = pattern.sub("[REDACTED]", cleaned)
    if max_chars is not None and max_chars > 0 and len(cleaned) > max_chars:
        return f"{cleaned[:max_chars]}... [truncated]"
    return cleaned


def redact_sensitive(
    obj: Any,
    *,
    extra_secrets: Iterable[str] = (),
    max_chars: int | None = None,
) -> Any:
    """Recursively mask secrets/canary tokens and truncate overly long strings for logs/traces."""
    limit = settings.agent_trace_max_chars if max_chars is None else max_chars
    secrets_tuple = tuple(s for s in extra_secrets if s)

    def _walk(value: Any) -> Any:
        if value is None or isinstance(value, (bool, int, float)):
            return value
        if isinstance(value, UUID):
            return str(value)
        if isinstance(value, (datetime, date)):
            return value.isoformat()
        if isinstance(value, str):
            return _redact_string(value, extra_secrets=secrets_tuple, max_chars=limit)
        if isinstance(value, dict):
            out: dict[str, Any] = {}
            for k, v in value.items():
                key_str = str(k)
                if (
                    key_str not in _TOKEN_COUNTER_KEYS
                    and _SENSITIVE_KEY_RE.search(key_str)
                    and v is not None
                ):
                    out[key_str] = "[REDACTED]"
                else:
                    out[key_str] = _walk(v)
            return out
        if isinstance(value, (list, tuple, set)):
            return [_walk(item) for item in value]
        return _redact_string(str(value), extra_secrets=secrets_tuple, max_chars=limit)

    return _walk(obj)


class ContextFilter(logging.Filter):
    """Inject correlation contextvars into every LogRecord."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id_var.get()
        record.run_id = run_id_var.get()
        record.session_id = session_id_var.get()
        record.channel = channel_var.get()
        return True


class JsonFormatter(logging.Formatter):
    """Emit one JSON object per log line with correlation fields and redacted extras."""

    def format(self, record: logging.LogRecord) -> str:
        ts = datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat()
        payload: dict[str, Any] = {
            "timestamp": ts,
            "level": record.levelname,
            "logger": record.name,
            "message": _redact_string(
                record.getMessage(),
                extra_secrets=(),
                max_chars=settings.agent_trace_max_chars,
            ),
            "request_id": getattr(record, "request_id", None),
            "run_id": getattr(record, "run_id", None),
            "session_id": getattr(record, "session_id", None),
            "channel": getattr(record, "channel", None),
        }
        extras = {
            k: redact_sensitive(v)
            for k, v in record.__dict__.items()
            if k not in _STANDARD_RECORD_ATTRS and not k.startswith("_")
        }
        if extras:
            payload.update(extras)
        if record.exc_info:
            payload["exc_info"] = _redact_string(
                self.formatException(record.exc_info),
                extra_secrets=(),
                max_chars=settings.agent_trace_max_chars * 2,
            )
        if record.stack_info:
            payload["stack_info"] = self.formatStack(record.stack_info)
        return json.dumps(payload, default=str, ensure_ascii=False)


class TextFormatter(logging.Formatter):
    """Human-readable log formatter for local development."""

    def format(self, record: logging.LogRecord) -> str:
        ts = datetime.fromtimestamp(record.created, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        ctx_parts = []
        for label, attr in (
            ("req", "request_id"),
            ("run", "run_id"),
            ("sess", "session_id"),
            ("ch", "channel"),
        ):
            val = getattr(record, attr, None)
            if val:
                ctx_parts.append(f"{label}={val}")
        ctx = f" [{' '.join(ctx_parts)}]" if ctx_parts else ""
        base = f"{ts} {record.levelname} {record.name}{ctx}: {record.getMessage()}"
        if record.exc_info:
            base = f"{base}\n{self.formatException(record.exc_info)}"
        return base


def setup_logging(
    *,
    level: str | None = None,
    log_format: str | None = None,
    log_file_path: str | None = None,
    max_bytes: int | None = None,
    backup_count: int | None = None,
) -> None:
    """Configure root logging with stdout and optional rotating JSON file handler."""
    eff_level = (level or settings.log_level or "INFO").upper()
    eff_format = (log_format or settings.log_format or "json").lower()
    eff_file = settings.log_file_path if log_file_path is None else log_file_path
    eff_max_bytes = settings.log_max_bytes if max_bytes is None else max_bytes
    eff_backups = settings.log_backup_count if backup_count is None else backup_count

    formatter: logging.Formatter = (
        TextFormatter() if eff_format == "text" else JsonFormatter()
    )
    ctx_filter = ContextFilter()

    root = logging.getLogger()
    for handler in list(root.handlers):
        root.removeHandler(handler)
        try:
            handler.close()
        except Exception:
            pass

    root.setLevel(getattr(logging, eff_level, logging.INFO))

    stdout_handler = logging.StreamHandler(sys.stdout)
    stdout_handler.setFormatter(formatter)
    stdout_handler.addFilter(ctx_filter)
    root.addHandler(stdout_handler)

    if eff_file:
        path = Path(eff_file)
        path.parent.mkdir(parents=True, exist_ok=True)
        file_handler = RotatingFileHandler(
            path,
            maxBytes=eff_max_bytes,
            backupCount=eff_backups,
            encoding="utf-8",
        )
        file_handler.setFormatter(JsonFormatter())
        file_handler.addFilter(ctx_filter)
        root.addHandler(file_handler)
