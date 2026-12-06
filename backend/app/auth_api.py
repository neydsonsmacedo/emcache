"""Authentication HTTP routes: email/password + 2FA email OTP, refresh, logout, and profile."""

import re
import time
from collections import defaultdict, deque
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from app import auth_service, db, email_service
from app.config import settings

router = APIRouter(prefix="/api/auth", tags=["auth"])

_RATE_LIMIT_WINDOW_SECONDS = 60
_RATE_LIMIT_MAX_ATTEMPTS = 15
_attempts_by_ip: dict[str, deque[float]] = defaultdict(deque)
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _enforce_rate_limit(request: Request) -> None:
    ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    bucket = _attempts_by_ip[ip]
    while bucket and (now - bucket[0]) > _RATE_LIMIT_WINDOW_SECONDS:
        bucket.popleft()
    if len(bucket) >= _RATE_LIMIT_MAX_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Muitas tentativas de autenticação. Aguarde um minuto.",
        )
    bucket.append(now)


def _normalize_email(raw_email: str) -> str:
    email = (raw_email or "").strip().lower()
    if not _EMAIL_RE.match(email) or len(email) > 255:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Informe um e-mail válido.",
        )
    return email


def _set_session_cookies(response: Response, access_token: str, refresh_token: str) -> None:
    response.set_cookie(
        key=auth_service.ACCESS_COOKIE_NAME,
        value=access_token,
        httponly=True,
        samesite="lax",
        secure=settings.auth_cookie_secure,
        max_age=max(1, settings.auth_access_token_minutes) * 60,
        path="/",
    )
    response.set_cookie(
        key=auth_service.REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        samesite="lax",
        secure=settings.auth_cookie_secure,
        max_age=max(1, settings.auth_refresh_token_days) * 86400,
        path="/api/auth",
    )


def _clear_session_cookies(response: Response) -> None:
    response.delete_cookie(key=auth_service.ACCESS_COOKIE_NAME, path="/")
    response.delete_cookie(key=auth_service.REFRESH_COOKIE_NAME, path="/api/auth")


def _public_user(user: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(user["id"]),
        "name": user.get("name"),
        "email": user.get("email"),
        "created_at": user.get("created_at"),
    }


class RegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    password: str = Field(min_length=1, max_length=128)


class VerifyEmailCodeRequest(BaseModel):
    challenge_id: UUID
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class ResendCodeRequest(BaseModel):
    challenge_id: UUID


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(default="", max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(min_length=5, max_length=255)


class ResetPasswordRequest(BaseModel):
    challenge_id: UUID
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    new_password: str = Field(min_length=8, max_length=128)


class RefreshTokenRequest(BaseModel):
    refresh_token: str | None = Field(default=None, min_length=8, max_length=256)


@router.post("/register")
async def register_account(
    body: RegisterRequest,
    request: Request,
) -> dict[str, Any]:
    """Create a new user account and send a 6-digit verification code by email."""
    _enforce_rate_limit(request)
    email = _normalize_email(body.email)
    password_hash = auth_service.hash_password(body.password)

    existing = await db.get_user_by_email(email)
    if existing and existing.get("email_verified_at") is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Já existe uma conta cadastrada com este e-mail.",
        )

    if existing:
        user = await db.update_user_credentials(
            user_id=existing["id"],
            name=body.name.strip(),
            password_hash=password_hash,
        )
        assert user is not None
    else:
        user = await db.create_user_with_password(
            name=body.name.strip(),
            email=email,
            password_hash=password_hash,
        )

    try:
        challenge_id, expires_in = await auth_service.create_and_send_email_challenge(
            user=user,
            purpose="register",
        )
    except auth_service.AuthNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except email_service.EmailNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except email_service.EmailDeliveryError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return {
        "challenge_id": str(challenge_id),
        "expires_in": expires_in,
        "cooldown_seconds": max(10, settings.auth_email_resend_cooldown_seconds),
        "detail": "Código de verificação enviado para o seu e-mail.",
    }


@router.post("/login")
async def login_with_password(
    body: LoginRequest,
    request: Request,
) -> dict[str, Any]:
    """Verify email and password, then send a 6-digit 2FA verification code by email."""
    _enforce_rate_limit(request)
    email = _normalize_email(body.email)
    user = await db.get_user_by_email(email)
    stored_hash = user.get("password_hash") if user else None
    password_ok = auth_service.verify_password(body.password, stored_hash)

    if not user or not password_ok:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="E-mail ou senha inválidos.",
        )

    purpose = "login" if user.get("email_verified_at") is not None else "register"
    try:
        challenge_id, expires_in = await auth_service.create_and_send_email_challenge(
            user=user,
            purpose=purpose,
        )
    except auth_service.AuthNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except email_service.EmailNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except email_service.EmailDeliveryError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return {
        "challenge_id": str(challenge_id),
        "expires_in": expires_in,
        "cooldown_seconds": max(10, settings.auth_email_resend_cooldown_seconds),
        "detail": "Código de verificação enviado para o seu e-mail.",
    }


@router.post("/verify-email-code")
async def verify_email_code(
    body: VerifyEmailCodeRequest,
    request: Request,
    response: Response,
) -> dict[str, Any]:
    """Validate the 6-digit email OTP and start an authenticated session."""
    _enforce_rate_limit(request)
    try:
        user, access_token, refresh_token = await auth_service.verify_email_challenge(
            challenge_id=body.challenge_id,
            code=body.code,
        )
    except auth_service.AuthNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except auth_service.AuthError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc

    _set_session_cookies(response, access_token, refresh_token)
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": max(1, settings.auth_access_token_minutes) * 60,
        "user": _public_user(user),
    }


@router.post("/resend-code")
async def resend_email_code(
    body: ResendCodeRequest,
    request: Request,
) -> dict[str, Any]:
    """Re-send a fresh 6-digit verification code after cooldown."""
    _enforce_rate_limit(request)
    try:
        challenge_id, expires_in = await auth_service.resend_email_challenge(body.challenge_id)
    except auth_service.EmailChallengeCooldownError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    except auth_service.AuthNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except auth_service.AuthError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except email_service.EmailNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except email_service.EmailDeliveryError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return {
        "challenge_id": str(challenge_id),
        "expires_in": expires_in,
        "cooldown_seconds": max(10, settings.auth_email_resend_cooldown_seconds),
        "detail": "Novo código enviado para o seu e-mail.",
    }


@router.post("/forgot-password")
async def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
) -> dict[str, Any]:
    """Send a 6-digit password-reset OTP to the user's email if the account exists."""
    _enforce_rate_limit(request)
    email = _normalize_email(body.email)
    user = await db.get_user_by_email(email)

    ttl_seconds = max(1, settings.auth_email_code_minutes) * 60
    cooldown_seconds = max(10, settings.auth_email_resend_cooldown_seconds)
    generic_detail = "Se o e-mail estiver cadastrado, enviaremos um código de recuperação."

    if not user:
        return {
            "challenge_id": str(uuid4()),
            "expires_in": ttl_seconds,
            "cooldown_seconds": cooldown_seconds,
            "detail": generic_detail,
        }

    try:
        challenge_id, expires_in = await auth_service.create_and_send_email_challenge(
            user=user,
            purpose="reset_password",
        )
    except auth_service.AuthNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except email_service.EmailNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except email_service.EmailDeliveryError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return {
        "challenge_id": str(challenge_id),
        "expires_in": expires_in,
        "cooldown_seconds": cooldown_seconds,
        "detail": generic_detail,
    }


@router.post("/reset-password")
async def reset_password(
    body: ResetPasswordRequest,
    request: Request,
) -> dict[str, Any]:
    """Validate the 6-digit email OTP and set a new password."""
    _enforce_rate_limit(request)
    try:
        await auth_service.reset_password_with_email_code(
            challenge_id=body.challenge_id,
            code=body.code,
            new_password=body.new_password,
        )
    except auth_service.AuthNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except auth_service.AuthError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return {
        "ok": True,
        "detail": "Senha redefinida com sucesso. Faça login com a nova senha.",
    }


@router.post("/change-password")
async def change_password(
    body: ChangePasswordRequest,
    current_user: dict[str, Any] = Depends(auth_service.get_current_user),
) -> dict[str, bool]:
    """Update the authenticated user's password."""
    try:
        await auth_service.change_user_password(
            user_id=current_user["id"],
            current_password=body.current_password,
            new_password=body.new_password,
        )
    except auth_service.AuthError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    return {"ok": True}


@router.post("/refresh")
async def refresh_session(
    request: Request,
    response: Response,
    body: RefreshTokenRequest | None = None,
) -> dict[str, Any]:
    """Rotate the refresh token and issue a new short-lived access token."""
    _enforce_rate_limit(request)
    raw_refresh = (
        (body.refresh_token if body else None)
        or request.cookies.get(auth_service.REFRESH_COOKIE_NAME)
        or ""
    )
    try:
        user, access_token, new_refresh = await auth_service.rotate_refresh_token(raw_refresh)
    except auth_service.AuthNotConfiguredError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except auth_service.AuthError as exc:
        _clear_session_cookies(response)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc)) from exc

    _set_session_cookies(response, access_token, new_refresh)
    return {
        "access_token": access_token,
        "token_type": "bearer",
        "expires_in": max(1, settings.auth_access_token_minutes) * 60,
        "user": _public_user(user),
    }


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    body: RefreshTokenRequest | None = None,
) -> dict[str, bool]:
    """Revoke the active refresh token and clear session cookies."""
    raw_refresh = (body.refresh_token if body else None) or request.cookies.get(
        auth_service.REFRESH_COOKIE_NAME
    )
    await auth_service.revoke_refresh_token(raw_refresh)
    _clear_session_cookies(response)
    return {"ok": True}


@router.get("/me")
async def get_me(
    current_user: dict[str, Any] = Depends(auth_service.get_current_user),
) -> dict[str, Any]:
    """Return the authenticated user's profile and linked channels."""
    identities = await db.list_user_identities(current_user["id"])
    return {
        **_public_user(current_user),
        "telegram_linked": any(ident.get("channel") == "telegram" for ident in identities),
        "identities": [
            {
                "channel": ident["channel"],
                "username": ident.get("username"),
                "created_at": ident.get("created_at"),
            }
            for ident in identities
        ],
    }
