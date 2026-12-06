"""Temporary token authentication (one-time exchange + short-lived JWT sessions)."""

import base64
import hashlib
import hmac
import json
import secrets
import time
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app import db, email_service
from app.config import settings

ACCESS_COOKIE_NAME = "emcache_access"
REFRESH_COOKIE_NAME = "emcache_refresh"

_bearer_scheme = HTTPBearer(auto_error=False)


class AuthNotConfiguredError(RuntimeError):
    """Raised when AUTH_SECRET_KEY is not configured."""


class AuthError(Exception):
    """Raised when a temporary or session token is missing, invalid, or expired."""


class EmailChallengeCooldownError(AuthError):
    """Raised when resend is requested before the cooldown period expires."""

    def __init__(self, message: str, retry_after_seconds: int) -> None:
        super().__init__(message)
        self.retry_after_seconds = retry_after_seconds


_SCRYPT_N = 16384
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 32
_DUMMY_SCRYPT_HASH = "scrypt$00112233445566778899aabbccddeeff$" + ("00" * _SCRYPT_DKLEN)


def hash_password(password: str) -> str:
    """Hash a plaintext password using scrypt with a random 16-byte salt."""
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN,
    )
    return f"scrypt${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    """Verify a password against a stored scrypt hash in constant time."""
    candidate_hash = stored_hash or _DUMMY_SCRYPT_HASH
    try:
        scheme, salt_hex, digest_hex = candidate_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
    except (ValueError, TypeError):
        return False

    actual = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=len(expected),
    )
    return bool(stored_hash) and hmac.compare_digest(actual, expected)


def hash_email_code(challenge_id: UUID | str, code: str) -> str:
    """Hash a 6-digit email verification code bound to its challenge ID."""
    secret = _secret_bytes()
    payload = f"{challenge_id}:{code.strip()}".encode("utf-8")
    return hmac.new(secret, payload, hashlib.sha256).hexdigest()


async def create_and_send_email_challenge(
    *,
    user: dict[str, Any],
    purpose: str,
) -> tuple[UUID, int]:
    """Generate a 6-digit OTP, persist its hash, and email it via SMTP."""
    to_email = str(user.get("email") or "").strip()
    if not to_email:
        raise AuthError("Usuário sem e-mail cadastrado")

    ttl_minutes = max(1, settings.auth_email_code_minutes)
    max_attempts = max(1, settings.auth_email_code_max_attempts)
    challenge_id = uuid4()
    code = f"{secrets.randbelow(1_000_000):06d}"
    expires_at = datetime.now(UTC) + timedelta(minutes=ttl_minutes)

    await db.create_email_verification_code(
        challenge_id=challenge_id,
        user_id=user["id"],
        purpose=purpose,
        code_hash=hash_email_code(challenge_id, code),
        max_attempts=max_attempts,
        expires_at=expires_at,
    )
    await email_service.send_verification_code_email(
        to_email=to_email,
        code=code,
        purpose=purpose,
        ttl_minutes=ttl_minutes,
    )
    return challenge_id, ttl_minutes * 60


async def verify_email_challenge(
    *,
    challenge_id: UUID | str,
    code: str,
) -> tuple[dict[str, Any], str, str]:
    """Validate a 6-digit email code and issue access + refresh tokens."""
    cleaned_code = (code or "").strip()
    if len(cleaned_code) != 6 or not cleaned_code.isdigit():
        raise AuthError("Código de verificação inválido")

    row = await db.consume_email_verification_code(
        challenge_id=challenge_id,
        code_hash=hash_email_code(challenge_id, cleaned_code),
    )
    if not row or row.get("purpose") == "reset_password":
        raise AuthError("Código inválido, expirado ou limite de tentativas atingido")

    if row.get("purpose") == "register":
        await db.mark_user_email_verified(row["user_id"])

    user = await db.get_user(row["user_id"])
    if not user:
        raise AuthError("Usuário não encontrado")

    access_token = create_access_token(user["id"])
    refresh_token, _ = await create_refresh_token(user["id"])
    return user, access_token, refresh_token


async def resend_email_challenge(challenge_id: UUID | str) -> tuple[UUID, int]:
    """Re-issue a fresh 6-digit code for an active challenge respecting cooldown."""
    existing = await db.get_email_verification_code(challenge_id)
    if not existing:
        raise AuthError("Solicitação de verificação não encontrada")

    cooldown = max(10, settings.auth_email_resend_cooldown_seconds)
    created_at = existing.get("created_at")
    if isinstance(created_at, datetime):
        created_utc = created_at if created_at.tzinfo else created_at.replace(tzinfo=UTC)
        elapsed = (datetime.now(UTC) - created_utc).total_seconds()
        if elapsed < cooldown:
            remaining = max(1, int(cooldown - elapsed))
            raise EmailChallengeCooldownError(
                f"Aguarde {remaining}s para reenviar o código.",
                retry_after_seconds=remaining,
            )

    user = await db.get_user(existing["user_id"])
    if not user:
        raise AuthError("Usuário não encontrado")

    return await create_and_send_email_challenge(
        user=user,
        purpose=str(existing.get("purpose") or "login"),
    )


async def reset_password_with_email_code(
    *,
    challenge_id: UUID | str,
    code: str,
    new_password: str,
) -> None:
    """Validate a reset-password email OTP and update the user's scrypt password hash."""
    cleaned_code = (code or "").strip()
    if len(cleaned_code) != 6 or not cleaned_code.isdigit():
        raise AuthError("Código de verificação inválido")

    existing = await db.get_email_verification_code(challenge_id)
    if not existing or existing.get("purpose") != "reset_password":
        raise AuthError("Código inválido, expirado ou limite de tentativas atingido")

    row = await db.consume_email_verification_code(
        challenge_id=challenge_id,
        code_hash=hash_email_code(challenge_id, cleaned_code),
    )
    if not row:
        raise AuthError("Código inválido, expirado ou limite de tentativas atingido")

    await db.update_user_credentials(
        user_id=row["user_id"],
        name=None,
        password_hash=hash_password(new_password),
    )
    await db.mark_user_email_verified(row["user_id"])


async def change_user_password(
    *,
    user_id: UUID | str,
    current_password: str,
    new_password: str,
) -> None:
    """Verify current password (when set) and update to a new scrypt password hash."""
    creds = await db.get_user_credentials(user_id)
    if not creds:
        raise AuthError("Usuário não encontrado")
    if creds.get("password_hash") and not verify_password(current_password, creds["password_hash"]):
        raise AuthError("Senha atual incorreta")
    await db.update_user_credentials(
        user_id=user_id,
        name=None,
        password_hash=hash_password(new_password),
    )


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
