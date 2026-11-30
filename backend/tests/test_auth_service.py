"""Unit tests for temporary token authentication (auth_service)."""

import sys
import time
import types
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

# Ensure backend/ is on sys.path when running unittest from repo root.
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


class TestAuthService(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        # Provide lightweight stubs if fastapi/psycopg are not installed on host Python.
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

        from app import auth_service  # noqa: E402

        cls.auth_service = auth_service

    def test_missing_secret_fails_closed(self) -> None:
        with patch.object(self.auth_service.settings, "auth_secret_key", ""):
            with self.assertRaises(self.auth_service.AuthNotConfiguredError):
                self.auth_service.create_access_token(uuid4())

    def test_access_token_roundtrip_and_tamper_detection(self) -> None:
        uid = uuid4()
        with patch.object(self.auth_service.settings, "auth_secret_key", "test-secret-key-12345"):
            token = self.auth_service.create_access_token(uid)
            self.assertEqual(self.auth_service.decode_access_token(token), uid)

            tampered = token[:-1] + ("A" if token[-1] != "A" else "B")
            with self.assertRaises(self.auth_service.AuthError):
                self.auth_service.decode_access_token(tampered)

    def test_expired_access_token_is_rejected(self) -> None:
        uid = uuid4()
        with patch.object(self.auth_service.settings, "auth_secret_key", "test-secret-key-12345"):
            with patch.object(self.auth_service.time, "time", return_value=time.time() - 7200):
                token = self.auth_service.create_access_token(uid)
            with self.assertRaises(self.auth_service.AuthError):
                self.auth_service.decode_access_token(token)

    async def test_exchange_and_refresh_token_flow(self) -> None:
        uid = uuid4()
        fake_user = {"id": uid, "name": "Tester", "email": "t@example.com"}
        with (
            patch.object(self.auth_service.settings, "auth_secret_key", "test-secret-key-12345"),
            patch.object(
                self.auth_service.db,
                "consume_auth_token",
                new=AsyncMock(side_effect=[{"user_id": uid}, None]),
            ),
            patch.object(self.auth_service.db, "get_user", new=AsyncMock(return_value=fake_user)),
            patch.object(self.auth_service.db, "create_auth_token", new=AsyncMock()),
        ):
            user, access, refresh = await self.auth_service.exchange_login_token("raw-temp-token")
            self.assertEqual(user["id"], uid)
            self.assertEqual(self.auth_service.decode_access_token(access), uid)
            self.assertTrue(len(refresh) >= 16)

            with self.assertRaises(self.auth_service.AuthError):
                await self.auth_service.exchange_login_token("raw-temp-token")


if __name__ == "__main__":
    unittest.main()
