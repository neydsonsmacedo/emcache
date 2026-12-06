"""Unit tests for email/password + 2FA email OTP authentication and Telegram /vincular."""

import sys
import types
import unittest
from datetime import UTC, datetime, timedelta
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


class TestEmailAuth(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        _ensure_stubs()
        from app import auth_service  # noqa: E402

        cls.auth_service = auth_service

        if "app.agent_service" not in sys.modules:
            try:
                from app import agent_service  # noqa: F401
            except ModuleNotFoundError:
                agent_stub = types.ModuleType("app.agent_service")
                agent_stub.process_user_message = AsyncMock()
                sys.modules["app.agent_service"] = agent_stub

        from app import telegram_service  # noqa: E402

        cls.telegram_service = telegram_service

    def test_scrypt_password_hash_and_verify(self) -> None:
        pw_hash = self.auth_service.hash_password("S3nhaForte!2026")
        self.assertTrue(pw_hash.startswith("scrypt$"))
        self.assertTrue(self.auth_service.verify_password("S3nhaForte!2026", pw_hash))
        self.assertFalse(self.auth_service.verify_password("SenhaErrada", pw_hash))
        self.assertFalse(self.auth_service.verify_password("qualquer", None))
        self.assertFalse(self.auth_service.verify_password("qualquer", "invalid-format"))

    async def test_email_challenge_create_and_verify(self) -> None:
        uid = uuid4()
        user = {"id": uid, "email": "alice@example.com", "name": "Alice"}
        captured: dict[str, str] = {}

        async def fake_send_email(*, to_email: str, code: str, purpose: str, ttl_minutes: int) -> None:
            captured["to_email"] = to_email
            captured["code"] = code
            captured["purpose"] = purpose

        with (
            patch.object(self.auth_service.settings, "auth_secret_key", "super-secret-test-key"),
            patch.object(self.auth_service.db, "create_email_verification_code", new=AsyncMock()),
            patch.object(
                self.auth_service.email_service,
                "send_verification_code_email",
                side_effect=fake_send_email,
            ),
        ):
            challenge_id, expires_in = await self.auth_service.create_and_send_email_challenge(
                user=user,
                purpose="register",
            )

        self.assertEqual(captured["to_email"], "alice@example.com")
        self.assertEqual(len(captured["code"]), 6)
        self.assertTrue(captured["code"].isdigit())
        self.assertEqual(expires_in, 600)

        with (
            patch.object(self.auth_service.settings, "auth_secret_key", "super-secret-test-key"),
            patch.object(
                self.auth_service.db,
                "consume_email_verification_code",
                new=AsyncMock(side_effect=[{"user_id": uid, "purpose": "register"}, None]),
            ),
            patch.object(self.auth_service.db, "mark_user_email_verified", new=AsyncMock()) as mark_mock,
            patch.object(self.auth_service.db, "get_user", new=AsyncMock(return_value=user)),
            patch.object(self.auth_service.db, "create_auth_token", new=AsyncMock()),
        ):
            resolved_user, access, refresh = await self.auth_service.verify_email_challenge(
                challenge_id=challenge_id,
                code=captured["code"],
            )
            self.assertEqual(resolved_user["id"], uid)
            self.assertEqual(self.auth_service.decode_access_token(access), uid)
            self.assertTrue(len(refresh) >= 16)
            mark_mock.assert_awaited_once_with(uid)

            # Reuse must be rejected
            with self.assertRaises(self.auth_service.AuthError):
                await self.auth_service.verify_email_challenge(
                    challenge_id=challenge_id,
                    code=captured["code"],
                )

    async def test_resend_challenge_enforces_cooldown(self) -> None:
        uid = uuid4()
        challenge_id = uuid4()
        recent_row = {
            "id": challenge_id,
            "user_id": uid,
            "purpose": "login",
            "created_at": datetime.now(UTC) - timedelta(seconds=10),
        }
        with (
            patch.object(self.auth_service.settings, "auth_email_resend_cooldown_seconds", 60),
            patch.object(
                self.auth_service.db,
                "get_email_verification_code",
                new=AsyncMock(return_value=recent_row),
            ),
        ):
            with self.assertRaises(self.auth_service.EmailChallengeCooldownError) as ctx:
                await self.auth_service.resend_email_challenge(challenge_id)
            self.assertGreater(ctx.exception.retry_after_seconds, 0)

    async def test_telegram_entrar_removed_and_vincular_works(self) -> None:
        uid = uuid4()
        send_mock = AsyncMock()
        with (
            patch.object(self.telegram_service.db, "get_user", new=AsyncMock(return_value={"id": uid})),
            patch.object(self.telegram_service.db, "link_user_identity", new=AsyncMock()) as link_mock,
            patch.object(self.telegram_service, "send_message", new=send_mock),
        ):
            self.assertFalse(await self.telegram_service._handle_command(12345, "/entrar", {}))
            self.assertFalse(await self.telegram_service._handle_command(12345, "/token", {}))

            handled = await self.telegram_service._handle_command(
                12345,
                f"/vincular {uid}",
                {"from": {"username": "neydson"}},
            )
            self.assertTrue(handled)
            link_mock.assert_awaited_once()
            self.assertIn("vinculada", send_mock.call_args[0][1])

    async def test_reset_password_with_email_code(self) -> None:
        uid = uuid4()
        challenge_id = uuid4()
        update_mock = AsyncMock()
        mark_mock = AsyncMock()

        with (
            patch.object(self.auth_service.settings, "auth_secret_key", "super-secret-test-key"),
            patch.object(
                self.auth_service.db,
                "get_email_verification_code",
                new=AsyncMock(return_value={"user_id": uid, "purpose": "reset_password"}),
            ),
            patch.object(
                self.auth_service.db,
                "consume_email_verification_code",
                new=AsyncMock(return_value={"user_id": uid, "purpose": "reset_password"}),
            ),
            patch.object(self.auth_service.db, "update_user_credentials", new=update_mock),
            patch.object(self.auth_service.db, "mark_user_email_verified", new=mark_mock),
        ):
            await self.auth_service.reset_password_with_email_code(
                challenge_id=challenge_id,
                code="123456",
                new_password="NovaSenha!2026",
            )
            update_mock.assert_awaited_once()
            kwargs = update_mock.call_args.kwargs
            self.assertEqual(kwargs["user_id"], uid)
            self.assertIsNone(kwargs["name"])
            self.assertTrue(self.auth_service.verify_password("NovaSenha!2026", kwargs["password_hash"]))
            mark_mock.assert_awaited_once_with(uid)

        # Login challenge cannot be used to reset password
        with (
            patch.object(self.auth_service.settings, "auth_secret_key", "super-secret-test-key"),
            patch.object(
                self.auth_service.db,
                "get_email_verification_code",
                new=AsyncMock(return_value={"user_id": uid, "purpose": "login"}),
            ),
        ):
            with self.assertRaises(self.auth_service.AuthError):
                await self.auth_service.reset_password_with_email_code(
                    challenge_id=challenge_id,
                    code="123456",
                    new_password="NovaSenha!2026",
                )


if __name__ == "__main__":
    unittest.main()
