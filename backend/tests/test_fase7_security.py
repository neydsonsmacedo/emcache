"""Security, multi-user isolation, and Fase 7 Telegram login link tests."""

import sys
import types
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _ensure_stubs() -> None:
    try:
        import fastapi  # noqa: F401
    except ModuleNotFoundError:
        fastapi_mod = types.ModuleType("fastapi")

        class HTTPException(Exception):
            def __init__(self, status_code: int, detail: str = "", headers=None):
                self.status_code = status_code
                self.detail = detail
                self.headers = headers

        fastapi_mod.Depends = lambda fn=None: fn
        fastapi_mod.HTTPException = HTTPException
        fastapi_mod.Request = object
        fastapi_mod.status = types.SimpleNamespace(HTTP_401_UNAUTHORIZED=401)

        sec_mod = types.ModuleType("fastapi.security")
        sec_mod.HTTPAuthorizationCredentials = object
        sec_mod.HTTPBearer = lambda auto_error=False: None
        sys.modules["fastapi"] = fastapi_mod
        sys.modules["fastapi.security"] = sec_mod

    try:
        import psycopg  # noqa: F401
    except ModuleNotFoundError:
        psycopg_mod = types.ModuleType("psycopg")
        psycopg_mod.rows = types.SimpleNamespace(dict_row=object)
        psycopg_mod.types = types.SimpleNamespace(
            json=types.SimpleNamespace(Jsonb=lambda v: v)
        )
        pool_mod = types.ModuleType("psycopg_pool")
        pool_mod.AsyncConnectionPool = MagicMock()
        sys.modules["psycopg"] = psycopg_mod
        sys.modules["psycopg.rows"] = psycopg_mod.rows
        sys.modules["psycopg.types"] = psycopg_mod.types
        sys.modules["psycopg.types.json"] = psycopg_mod.types.json
        sys.modules["psycopg_pool"] = pool_mod

    try:
        import pydantic_settings  # noqa: F401
    except ModuleNotFoundError:
        ps_mod = types.ModuleType("pydantic_settings")

        class BaseSettings:
            def __init__(self, **kwargs):
                for k, v in self.__class__.__dict__.items():
                    if not k.startswith("_") and not callable(v) and not isinstance(v, property):
                        setattr(self, k, v)
                for k, v in kwargs.items():
                    setattr(self, k, v)

        ps_mod.BaseSettings = BaseSettings
        ps_mod.SettingsConfigDict = lambda **kwargs: {}
        sys.modules["pydantic_settings"] = ps_mod

    try:
        import httpx  # noqa: F401
    except ModuleNotFoundError:
        httpx_mod = types.ModuleType("httpx")
        httpx_mod.AsyncClient = MagicMock()
        sys.modules["httpx"] = httpx_mod


class TestFase7Security(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        _ensure_stubs()
        from app import auth_service  # noqa: E402
        import fastapi  # noqa: E402

        cls.auth_service = auth_service
        cls.HTTPException = fastapi.HTTPException

        # Load telegram_service with lightweight stubs for agent_service if needed.
        if "app.agent_service" not in sys.modules:
            try:
                from app import agent_service  # noqa: F401
            except ModuleNotFoundError:
                agent_stub = types.ModuleType("app.agent_service")
                agent_stub.process_user_message = AsyncMock()
                sys.modules["app.agent_service"] = agent_stub

        from app import telegram_service  # noqa: E402

        cls.telegram_service = telegram_service

    async def test_get_current_user_rejects_missing_session(self) -> None:
        fake_request = types.SimpleNamespace(cookies={})
        with self.assertRaises(self.HTTPException) as ctx:
            await self.auth_service.get_current_user(fake_request, credentials=None)
        self.assertEqual(ctx.exception.status_code, 401)

    async def test_get_current_user_accepts_cookie_and_isolates_user(self) -> None:
        user_a_id = uuid4()
        user_b_id = uuid4()
        user_a = {"id": user_a_id, "name": "Alice"}

        with (
            patch.object(self.auth_service.settings, "auth_secret_key", "super-secret-test-key"),
            patch.object(
                self.auth_service.db,
                "get_user",
                new=AsyncMock(side_effect=lambda uid: user_a if str(uid) == str(user_a_id) else None),
            ),
        ):
            token_a = self.auth_service.create_access_token(user_a_id)
            req_a = types.SimpleNamespace(
                cookies={self.auth_service.ACCESS_COOKIE_NAME: token_a}
            )
            resolved = await self.auth_service.get_current_user(req_a, credentials=None)
            self.assertEqual(resolved["id"], user_a_id)
            self.assertNotEqual(resolved["id"], user_b_id)

    async def test_refresh_token_rejects_reuse(self) -> None:
        uid = uuid4()
        fake_user = {"id": uid, "name": "Alice"}
        with (
            patch.object(self.auth_service.settings, "auth_secret_key", "super-secret-test-key"),
            patch.object(
                self.auth_service.db,
                "consume_auth_token",
                new=AsyncMock(side_effect=[{"user_id": uid}, None]),
            ),
            patch.object(self.auth_service.db, "get_user", new=AsyncMock(return_value=fake_user)),
            patch.object(self.auth_service.db, "create_auth_token", new=AsyncMock()),
        ):
            user, access, new_refresh = await self.auth_service.rotate_refresh_token("valid-refresh-1")
            self.assertEqual(user["id"], uid)
            self.assertTrue(access)
            self.assertTrue(new_refresh)

            with self.assertRaises(self.auth_service.AuthError):
                await self.auth_service.rotate_refresh_token("valid-refresh-1")

    async def test_telegram_entrar_without_public_url(self) -> None:
        uid = uuid4()
        msg = {"from": {"first_name": "Neydson", "username": "neydson"}}
        send_mock = AsyncMock()
        with (
            patch.object(self.telegram_service.settings, "public_app_url", ""),
            patch.object(self.telegram_service.settings, "auth_exchange_token_minutes", 10),
            patch.object(
                self.telegram_service.db,
                "get_or_create_user_by_identity",
                new=AsyncMock(return_value={"id": uid}),
            ),
            patch.object(
                self.telegram_service.auth_service,
                "create_exchange_token",
                new=AsyncMock(return_value=("tok_abc123", object())),
            ),
            patch.object(self.telegram_service, "send_message", new=send_mock),
        ):
            handled = await self.telegram_service._handle_command(12345, "/entrar", msg)
            self.assertTrue(handled)
            sent_text = send_mock.call_args[0][1]
            self.assertIn("tok_abc123", sent_text)
            self.assertNotIn("/login?token=", sent_text)

    async def test_telegram_token_with_public_url_sends_clickable_link(self) -> None:
        uid = uuid4()
        msg = {"from": {"first_name": "Neydson", "username": "neydson"}}
        send_mock = AsyncMock()
        with (
            patch.object(self.telegram_service.settings, "public_app_url", "https://emcache.com.br/"),
            patch.object(self.telegram_service.settings, "auth_exchange_token_minutes", 10),
            patch.object(
                self.telegram_service.db,
                "get_or_create_user_by_identity",
                new=AsyncMock(return_value={"id": uid}),
            ),
            patch.object(
                self.telegram_service.auth_service,
                "create_exchange_token",
                new=AsyncMock(return_value=("tok_xyz789", object())),
            ),
            patch.object(self.telegram_service, "send_message", new=send_mock),
        ):
            handled = await self.telegram_service._handle_command(12345, "/token", msg)
            self.assertTrue(handled)
            sent_text = send_mock.call_args[0][1]
            self.assertIn("https://emcache.com.br/login?token=tok_xyz789", sent_text)
            self.assertIn("tok_xyz789", sent_text)


if __name__ == "__main__":
    unittest.main()
