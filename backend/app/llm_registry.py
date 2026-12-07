"""Per-user LLM provider resolution (BYOK), anti-SSRF validation and API-key encryption."""

import ipaddress
import logging
import re
import socket
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse
from uuid import UUID

from cryptography.fernet import Fernet, InvalidToken

from app import db
from app.config import settings
from app.sql_loader import load_sql

logger = logging.getLogger(__name__)

CAPABILITIES = ("chat", "vision", "transcription")

_MISSING_CAPABILITY_MESSAGES = {
    "chat": "Nenhum provedor de LLM ativo configurado. Acesse Configurações para cadastrar sua própria chave de API.",
    "vision": "Nenhum modelo de visão configurado. Adicione um modelo de visão no seu provedor em Configurações para analisar imagens.",
    "transcription": "Nenhum modelo de transcrição configurado. Adicione um modelo de transcrição no seu provedor em Configurações para enviar áudios.",
}

_BLOCKED_HOSTS = frozenset(
    {
        "localhost",
        "localhost.localdomain",
        "postgres",
        "backend",
        "frontend",
        "redis",
        "db",
        "metadata.google.internal",
    }
)
_BLOCKED_SUFFIXES = (".local", ".internal", ".localhost")

_SENSITIVE_PATTERNS = (
    re.compile(r"Bearer\s+\S+", re.IGNORECASE),
    re.compile(r"sk-[A-Za-z0-9_\-]{8,}"),
    re.compile(r"gsk_[A-Za-z0-9_\-]{8,}"),
    re.compile(r"AIza[A-Za-z0-9_\-]{10,}"),
    re.compile(r"xi-api-key[:=]\s*\S+", re.IGNORECASE),
    re.compile(r"api[_-]?key[:=]\s*\S+", re.IGNORECASE),
)


class LLMError(RuntimeError):
    pass


class LLMNotConfiguredError(LLMError):
    def __init__(self, capability: str = "chat", message: str | None = None):
        self.capability = capability
        super().__init__(
            message
            or _MISSING_CAPABILITY_MESSAGES.get(
                capability, "Nenhum provedor de LLM configurado."
            )
        )


@dataclass(frozen=True)
class LLMTarget:
    provider: str
    base_url: str
    api_key: str
    chat_model: str | None = None
    vision_model: str | None = None
    transcription_model: str | None = None
    config_id: UUID | None = None
    source: str = "user"

    def model_for(self, capability: str) -> str | None:
        if capability not in CAPABILITIES:
            raise ValueError(f"Capability inválida: {capability}")
        return getattr(self, f"{capability}_model")

    def identity(self, capability: str) -> tuple:
        return (self.base_url.rstrip("/"), self.model_for(capability), self.api_key)


# --------------------------------------------------------------------------- security & crypto


def sanitize_error_text(text: str | None, max_len: int = 300) -> str | None:
    """Redact potential API keys/tokens from error messages before logging or returning."""
    if not text:
        return None
    cleaned = text
    for pattern in _SENSITIVE_PATTERNS:
        cleaned = pattern.sub("[REDACTED]", cleaned)
    return cleaned[:max_len]


def validate_base_url(base_url: str, *, allow_private: bool | None = None) -> str:
    """Validate an LLM provider base URL against SSRF and unsafe schemes."""
    url = (base_url or "").strip()
    if not url:
        raise ValueError("Base URL obrigatória")

    parsed = urlparse(url)
    allow = settings.llm_allow_private_base_urls if allow_private is None else allow_private
    allowed_schemes = {"http", "https"} if allow else {"https"}
    if parsed.scheme.lower() not in allowed_schemes:
        msg = "Base URL deve usar HTTPS" if not allow else "Base URL deve usar HTTP ou HTTPS"
        raise ValueError(msg)

    if not parsed.hostname:
        raise ValueError("Base URL inválida: host ausente")

    if parsed.username or parsed.password:
        raise ValueError("Base URL não deve conter credenciais embutidas")

    if not allow:
        host = parsed.hostname.rstrip(".").lower()
        if host in _BLOCKED_HOSTS or host.endswith(_BLOCKED_SUFFIXES):
            raise ValueError("Base URL aponta para endereço privado ou restrito")

        try:
            ip = ipaddress.ip_address(host)
        except ValueError:
            ip = None

        if ip is not None:
            if not ip.is_global:
                raise ValueError("Base URL aponta para endereço privado ou restrito")
        else:
            try:
                addr_infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
            except socket.gaierror as exc:
                raise ValueError("Não foi possível resolver o host da Base URL") from exc
            if not addr_infos:
                raise ValueError("Não foi possível resolver o host da Base URL")
            for _, _, _, _, sockaddr in addr_infos:
                ip_str = str(sockaddr[0]).split("%")[0]
                resolved_ip = ipaddress.ip_address(ip_str)
                if not resolved_ip.is_global:
                    raise ValueError("Base URL aponta para endereço privado ou restrito")

    return url


def _fernet() -> Fernet:
    key = settings.llm_keys_encryption_key
    if not key:
        raise LLMError("LLM_KEYS_ENCRYPTION_KEY não configurada")
    try:
        return Fernet(key.encode())
    except ValueError as exc:
        raise LLMError("LLM_KEYS_ENCRYPTION_KEY inválida (use Fernet.generate_key())") from exc


def validate_encryption_key() -> None:
    """Fail-fast check that LLM_KEYS_ENCRYPTION_KEY is present and valid."""
    _fernet()


def encrypt_api_key(api_key: str) -> str:
    return _fernet().encrypt(api_key.encode()).decode()


def decrypt_api_key(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken as exc:
        raise LLMError("Não foi possível descriptografar a chave da API") from exc


# --------------------------------------------------------------------------- chain


def _row_to_target(row: dict[str, Any]) -> LLMTarget:
    return LLMTarget(
        provider=row["provider"],
        base_url=row["base_url"],
        api_key=decrypt_api_key(row["api_key_encrypted"]),
        chat_model=row["chat_model"],
        vision_model=row["vision_model"],
        transcription_model=row["transcription_model"],
        config_id=row["id"],
        source="user",
    )


async def _user_targets(user_id: UUID | str) -> list[LLMTarget]:
    async with db.pool.connection() as conn:
        cur = await conn.execute(
            load_sql("llm_configs/list_by_user.sql"),
            {"user_id": str(user_id), "only_active": True},
        )
        rows = await cur.fetchall()
    targets: list[LLMTarget] = []
    for row in rows:
        try:
            validate_base_url(row["base_url"])
            targets.append(_row_to_target(row))
        except (LLMError, ValueError) as exc:
            logger.warning("Config LLM %s ignorada: %s", row["id"], exc)
    return targets


async def resolve_llm_chain(
    user_id: UUID | str | None, capability: str = "chat"
) -> list[LLMTarget]:
    """Ordered per-user targets supporting a capability (strict BYOK, no global fallback)."""
    if not user_id:
        return []

    try:
        candidates = await _user_targets(user_id)
    except Exception:
        logger.exception("Falha ao carregar configs LLM do usuário")
        return []

    chain: list[LLMTarget] = []
    seen: set[tuple] = set()
    for target in candidates:
        if not target.model_for(capability):
            continue
        ident = target.identity(capability)
        if ident in seen:
            continue
        seen.add(ident)
        chain.append(target)
    return chain


async def get_user_llm_status(user_id: UUID | str) -> dict[str, Any]:
    """Return configured capabilities summary for the authenticated user."""
    targets = await _user_targets(user_id)
    return {
        "has_chat": any(bool(t.chat_model) for t in targets),
        "has_vision": any(bool(t.vision_model) for t in targets),
        "has_transcription": any(bool(t.transcription_model) for t in targets),
        "active_count": len(targets),
    }


# --------------------------------------------------------------------------- CRUD


def _public(row: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in row.items() if k != "api_key_encrypted"}
    out["api_key_masked"] = f"••••{row['api_key_last4']}"
    return out


async def list_configs(user_id: UUID | str) -> list[dict[str, Any]]:
    async with db.pool.connection() as conn:
        cur = await conn.execute(
            load_sql("llm_configs/list_by_user.sql"),
            {"user_id": str(user_id), "only_active": False},
        )
        return [_public(r) for r in await cur.fetchall()]


async def _get_row(config_id: UUID | str, user_id: UUID | str) -> dict[str, Any] | None:
    async with db.pool.connection() as conn:
        cur = await conn.execute(
            load_sql("llm_configs/get_by_id.sql"),
            {"id": str(config_id), "user_id": str(user_id)},
        )
        return await cur.fetchone()


async def get_target_by_config(config_id: UUID | str, user_id: UUID | str) -> LLMTarget | None:
    row = await _get_row(config_id, user_id)
    return _row_to_target(row) if row else None


async def create_config(
    *,
    user_id: UUID | str,
    name: str,
    provider: str,
    base_url: str,
    api_key: str,
    chat_model: str,
    vision_model: str | None = None,
    transcription_model: str | None = None,
    priority: int = 1,
    is_active: bool = True,
) -> dict[str, Any]:
    if not api_key.strip():
        raise ValueError("api_key obrigatória")
    clean_chat_model = chat_model.strip()
    if not clean_chat_model:
        raise ValueError("chat_model obrigatório")
    clean_base_url = validate_base_url(base_url)

    params = {
        "user_id": str(user_id),
        "name": name.strip(),
        "provider": provider.strip().lower(),
        "base_url": clean_base_url,
        "api_key_encrypted": encrypt_api_key(api_key.strip()),
        "api_key_last4": api_key.strip()[-4:],
        "chat_model": clean_chat_model,
        "vision_model": (vision_model or "").strip() or None,
        "transcription_model": (transcription_model or "").strip() or None,
        "priority": priority,
        "is_active": is_active,
    }
    async with db.pool.connection() as conn:
        cur = await conn.execute(load_sql("llm_configs/create.sql"), params)
        row = await cur.fetchone()
    assert row is not None
    return _public(row)


async def update_config(
    config_id: UUID | str, user_id: UUID | str, changes: dict[str, Any]
) -> dict[str, Any] | None:
    existing = await _get_row(config_id, user_id)
    if not existing:
        return None

    params = {
        "id": str(config_id),
        "user_id": str(user_id),
        **{
            k: existing[k]
            for k in (
                "name", "provider", "base_url", "api_key_encrypted", "api_key_last4",
                "chat_model", "vision_model", "transcription_model", "priority", "is_active",
            )
        },
    }
    new_key = changes.pop("api_key", None)
    if isinstance(new_key, str) and new_key.strip():
        cleaned_key = new_key.strip()
        params["api_key_encrypted"] = encrypt_api_key(cleaned_key)
        params["api_key_last4"] = cleaned_key[-4:]
    if "base_url" in changes:
        changes["base_url"] = validate_base_url(str(changes["base_url"] or ""))
    if "chat_model" in changes:
        clean_chat_model = str(changes["chat_model"] or "").strip()
        if not clean_chat_model:
            raise ValueError("chat_model obrigatório")
        changes["chat_model"] = clean_chat_model

    for key, value in changes.items():
        if key in params and key not in ("id", "user_id"):
            params[key] = value.strip() if isinstance(value, str) else value
    for key in ("vision_model", "transcription_model"):
        params[key] = params[key] or None

    async with db.pool.connection() as conn:
        cur = await conn.execute(load_sql("llm_configs/update.sql"), params)
        row = await cur.fetchone()
    return _public(row) if row else None


async def delete_config(config_id: UUID | str, user_id: UUID | str) -> bool:
    async with db.pool.connection() as conn:
        cur = await conn.execute(
            load_sql("llm_configs/delete.sql"),
            {"id": str(config_id), "user_id": str(user_id)},
        )
        return await cur.fetchone() is not None
