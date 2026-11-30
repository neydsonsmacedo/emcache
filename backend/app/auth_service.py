"""Temporary token authentication (one-time exchange + short-lived JWT sessions)."""

import base64
import hashlib
import hmac
import json
import secrets
import time
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app import db
from app.config import settings

ACCESS_COOKIE_NAME = "emcache_access"
REFRESH_COOKIE_NAME = "emcache_refresh"

_bearer_scheme = HTTPBearer(auto_error=False)


class AuthNotConfiguredError(RuntimeError):
    """Raised when AUTH_SECRET_KEY is not configured."""


class AuthError(Exception):
    """Raised when a temporary or session token is missing, invalid, or expired."""


def _secret_bytes() -> bytes:
    secret = (settings.auth_secret_key or "").strip()
    if not secret:
        raise AuthNotConfiguredError("AUTH_SECRET_KEY não configurada")
    return secret.encode("utf-8")


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def hash_token(raw_token: str) -> str:
    """Return the SHA-256 hex digest of a raw token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_access_token(user_id: UUID | str) -> str:
    """Create a short-lived HMAC-SHA256 JWT access token for the given user."""
    secret = _secret_bytes()
    now = int(time.time())
    exp = now + max(1, settings.auth_access_token_minutes) * 60
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": str(user_id),
        "iat": now,
        "exp": exp,
        "jti": secrets.token_hex(12),
        "type": "access",
    }
    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(secret, signing_input, hashlib.sha256).digest()
    return f"{header_b64}.{payload_b64}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> UUID:
    """Validate an access JWT and return the subject user UUID."""
    secret = _secret_bytes()
    parts = token.split(".")
    if len(parts) != 3:
        raise AuthError("Token de sessão malformado")
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(secret, signing_input, hashlib.sha256).digest()
    try:
        actual_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(actual_sig, expected_sig):
            raise AuthError("Assinatura do token inválida")
        header = json.loads(_b64url_decode(header_b64))
        payload = json.loads(_b64url_decode(payload_b64))
    except AuthError:
        raise
    except Exception as exc:
        raise AuthError("Token de sessão inválido") from exc

    if header.get("alg") != "HS256" or payload.get("type") != "access":
        raise AuthError("Tipo de token inválido")

    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or exp <= time.time():
        raise AuthError("Token de sessão expirado")

    try:
        return UUID(str(payload.get("sub")))
    except ValueError as exc:
        raise AuthError("Identificador de usuário inválido no token") from exc


async def create_exchange_token(user_id: UUID | str) -> tuple[str, datetime]:
    """Generate a single-use temporary login token and store only its SHA-256 hash."""
    raw_token = secrets.token_urlsafe(32)
    expires_at = datetime.now(UTC) + timedelta(minutes=max(1, settings.auth_exchange_token_minutes))
    await db.create_auth_token(
        user_id=user_id,
        token_hash=hash_token(raw_token),
        purpose="login",
        expires_at=expires_at,
    )
    return raw_token, expires_at


async def create_refresh_token(user_id: UUID | str) -> tuple[str, datetime]:
    """Generate a refresh token and store only its SHA-256 hash."""
    raw_token = secrets.token_urlsafe(32)
    expires_at = datetime.now(UTC) + timedelta(days=max(1, settings.auth_refresh_token_days))
    await db.create_auth_token(
        user_id=user_id,
        token_hash=hash_token(raw_token),
        purpose="refresh",
        expires_at=expires_at,
    )
    return raw_token, expires_at


async def exchange_login_token(raw_token: str) -> tuple[dict[str, Any], str, str]:
    """Consume a one-time login token and issue an access + refresh token pair."""
    cleaned = (raw_token or "").strip()
    if not cleaned:
        raise AuthError("Token temporário obrigatório")
    row = await db.consume_auth_token(token_hash=hash_token(cleaned), purpose="login")
    if not row:
        raise AuthError("Token temporário inválido, já utilizado ou expirado")
    user = await db.get_user(row["user_id"])
    if not user:
        raise AuthError("Usuário não encontrado")
    access_token = create_access_token(user["id"])
    refresh_token, _ = await create_refresh_token(user["id"])
    return user, access_token, refresh_token


async def rotate_refresh_token(raw_refresh_token: str) -> tuple[dict[str, Any], str, str]:
    """Consume a valid refresh token and issue a fresh access + refresh token pair."""
    cleaned = (raw_refresh_token or "").strip()
    if not cleaned:
        raise AuthError("Refresh token ausente")
    row = await db.consume_auth_token(token_hash=hash_token(cleaned), purpose="refresh")
    if not row:
        raise AuthError("Refresh token inválido ou expirado")
    user = await db.get_user(row["user_id"])
    if not user:
        raise AuthError("Usuário não encontrado")
    access_token = create_access_token(user["id"])
    new_refresh_token, _ = await create_refresh_token(user["id"])
    return user, access_token, new_refresh_token


async def revoke_refresh_token(raw_refresh_token: str | None) -> None:
    """Revoke a refresh token if present."""
    if raw_refresh_token and raw_refresh_token.strip():
        await db.revoke_auth_token(hash_token(raw_refresh_token.strip()))


def _extract_token(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None,
) -> str | None:
    if credentials and credentials.scheme.lower() == "bearer" and credentials.credentials:
        return credentials.credentials
    return request.cookies.get(ACCESS_COOKIE_NAME)


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> dict[str, Any]:
    """FastAPI dependency that resolves the authenticated user from the session token."""
    token = _extract_token(request, credentials)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autenticação necessária",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        user_id = decode_access_token(token)
    except AuthNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except AuthError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    user = await db.get_user(user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuário não encontrado",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user
