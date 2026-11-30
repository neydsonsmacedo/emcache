"""Authentication HTTP routes: temporary token exchange, refresh, logout, and profile."""

import time
from collections import defaultdict, deque
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from app import auth_service, db
from app.config import settings

router = APIRouter(prefix="/api/auth", tags=["auth"])

_RATE_LIMIT_WINDOW_SECONDS = 60
_RATE_LIMIT_MAX_ATTEMPTS = 15
_attempts_by_ip: dict[str, deque[float]] = defaultdict(deque)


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


class ExchangeTokenRequest(BaseModel):
    token: str = Field(min_length=8, max_length=256)


class RefreshTokenRequest(BaseModel):
    refresh_token: str | None = Field(default=None, min_length=8, max_length=256)


@router.post("/exchange")
async def exchange_token(
    body: ExchangeTokenRequest,
    request: Request,
    response: Response,
) -> dict[str, Any]:
    """Exchange a one-time temporary token for a short-lived session."""
    _enforce_rate_limit(request)
    try:
        user, access_token, refresh_token = await auth_service.exchange_login_token(body.token)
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
        "identities": [
            {
                "channel": ident["channel"],
                "username": ident.get("username"),
                "created_at": ident.get("created_at"),
            }
            for ident in identities
        ],
    }
