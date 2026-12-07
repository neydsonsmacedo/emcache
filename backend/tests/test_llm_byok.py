"""Tests for strict BYOK LLM resolution, anti-SSRF validation, and error handling."""

import os
import socket
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from cryptography.fernet import Fernet

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _mock_public_dns(*_args, **_kwargs):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("104.18.7.192", 0))]


class TestLLMBYOK(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        from app import agent_service, config, llm_registry, telegram_service

        cls.config = config
        cls.llm_registry = llm_registry
        cls.agent_service = agent_service
        cls.telegram_service = telegram_service

    def test_global_llm_settings_removed(self) -> None:
        s = self.config.Settings()
        for removed in (
            "llm_provider",
            "llm_api_key",
            "llm_base_url",
            "llm_model",
            "vision_model",
            "transcription_model",
            "llm_fallback_provider",
            "llm_fallback_api_key",
            "llm_fallback_base_url",
            "llm_fallback_model",
            "llm_fallback_vision_model",
            "llm_fallback_transcription_model",
            "elevenlabs_api_key",
            "elevenlabs_base_url",
            "elevenlabs_transcription_model",
        ):
            self.assertFalse(hasattr(s, removed), f"Campo global ainda existe: {removed}")
        self.assertTrue(hasattr(s, "llm_keys_encryption_key"))
        self.assertTrue(hasattr(s, "llm_allow_private_base_urls"))

    async def test_resolve_llm_chain_no_env_fallback_and_user_isolation(self) -> None:
        self.assertEqual(await self.llm_registry.resolve_llm_chain(None, "chat"), [])

        user_a = uuid4()
        user_b = uuid4()
        fernet_key = Fernet.generate_key().decode()
        token_a = Fernet(fernet_key.encode()).encrypt(b"sk-user-a-secret-1234").decode()

        row_a = {
            "id": uuid4(),
            "user_id": user_a,
            "name": "OpenAI A",
            "provider": "openai",
            "base_url": "https://api.openai.com/v1",
            "api_key_encrypted": token_a,
            "api_key_last4": "1234",
            "chat_model": "gpt-4o-mini",
            "vision_model": None,
            "transcription_model": None,
            "priority": 1,
            "is_active": True,
        }

        async def fake_execute(_sql, params):
            cur = MagicMock()
            if params["user_id"] == str(user_a):
                cur.fetchall = AsyncMock(return_value=[row_a])
            else:
                cur.fetchall = AsyncMock(return_value=[])
            return cur

        fake_conn = MagicMock()
        fake_conn.execute = AsyncMock(side_effect=fake_execute)
        fake_pool_cm = MagicMock()
        fake_pool_cm.__aenter__ = AsyncMock(return_value=fake_conn)
        fake_pool_cm.__aexit__ = AsyncMock(return_value=False)

        with (
            patch.dict(os.environ, {"LLM_API_KEY": "sk-global-leak-should-not-be-used"}),
            patch.object(self.llm_registry.settings, "llm_keys_encryption_key", fernet_key),
            patch.object(self.llm_registry.settings, "llm_allow_private_base_urls", False),
            patch.object(self.llm_registry.socket, "getaddrinfo", side_effect=_mock_public_dns),
            patch.object(self.llm_registry.db.pool, "connection", return_value=fake_pool_cm),
        ):
            chain_a = await self.llm_registry.resolve_llm_chain(user_a, "chat")
            chain_b = await self.llm_registry.resolve_llm_chain(user_b, "chat")

        self.assertEqual(len(chain_a), 1)
        self.assertEqual(chain_a[0].api_key, "sk-user-a-secret-1234")
        self.assertEqual(chain_a[0].source, "user")
        self.assertEqual(chain_b, [])

    def test_validate_base_url_anti_ssrf(self) -> None:
        blocked = [
            "http://api.openai.com/v1",
            "https://localhost/v1",
            "https://127.0.0.1/v1",
            "https://169.254.169.254/latest",
            "https://10.0.0.5/v1",
            "https://192.168.1.10/v1",
            "https://postgres:5432",
            "https://user:pass@api.openai.com/v1",
            "https://service.internal/v1",
        ]
        for url in blocked:
            with self.subTest(url=url):
                with self.assertRaises(ValueError):
                    self.llm_registry.validate_base_url(url, allow_private=False)

        # Domain resolving to a private IP must be rejected
        with patch.object(
            self.llm_registry.socket,
            "getaddrinfo",
            return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.1", 0))],
        ):
            with self.assertRaises(ValueError):
                self.llm_registry.validate_base_url("https://rebind.example.com/v1", allow_private=False)

        # Public domain resolving to public IP is accepted
        with patch.object(self.llm_registry.socket, "getaddrinfo", side_effect=_mock_public_dns):
            self.assertEqual(
                self.llm_registry.validate_base_url("https://api.openai.com/v1", allow_private=False),
                "https://api.openai.com/v1",
            )

        # Local HTTP allowed only when allow_private=True
        self.assertEqual(
            self.llm_registry.validate_base_url("http://localhost:11434/v1", allow_private=True),
            "http://localhost:11434/v1",
        )

    def test_sanitize_error_text(self) -> None:
        raw = "Erro Authorization: Bearer secret-tok-123 key sk-proj-abcdef123456 gsk_xyz987654 AIzaSyDummyKey123456"
        sanitized = self.llm_registry.sanitize_error_text(raw)
        assert sanitized is not None
        self.assertNotIn("secret-tok-123", sanitized)
        self.assertNotIn("sk-proj-abcdef123456", sanitized)
        self.assertNotIn("gsk_xyz987654", sanitized)
        self.assertNotIn("AIzaSyDummyKey123456", sanitized)
        self.assertIn("[REDACTED]", sanitized)

    def test_validate_encryption_key(self) -> None:
        with patch.object(self.llm_registry.settings, "llm_keys_encryption_key", ""):
            with self.assertRaises(self.llm_registry.LLMError):
                self.llm_registry.validate_encryption_key()

        with patch.object(self.llm_registry.settings, "llm_keys_encryption_key", "not-a-fernet-key"):
            with self.assertRaises(self.llm_registry.LLMError):
                self.llm_registry.validate_encryption_key()

        valid = Fernet.generate_key().decode()
        with patch.object(self.llm_registry.settings, "llm_keys_encryption_key", valid):
            self.llm_registry.validate_encryption_key()

    async def test_agent_raises_when_missing_chat_and_does_not_persist_message(self) -> None:
        uid = uuid4()
        session = {"id": uuid4(), "pending_transaction_id": None}
        append_mock = AsyncMock()

        with (
            patch.object(
                self.agent_service.db,
                "get_or_create_chat_session",
                new=AsyncMock(return_value=session),
            ),
            patch.object(self.agent_service.db, "append_chat_message", new=append_mock),
            patch.object(
                self.agent_service.llm_registry,
                "resolve_llm_chain",
                new=AsyncMock(return_value=[]),
            ),
            patch.object(self.agent_service.MetricsRecorder, "flush", new=AsyncMock()),
        ):
            with self.assertRaises(self.llm_registry.LLMNotConfiguredError) as ctx:
                await self.agent_service.handle_message(
                    user_id=uid,
                    channel="web",
                    message="Gastei 50 reais",
                )
            self.assertEqual(ctx.exception.capability, "chat")
            append_mock.assert_not_awaited()

    async def test_agent_raises_when_missing_vision_or_transcription(self) -> None:
        uid = uuid4()
        session = {"id": uuid4(), "pending_transaction_id": None}
        chat_target = self.llm_registry.LLMTarget(
            provider="openai",
            base_url="https://api.openai.com/v1",
            api_key="sk-test-1234",
            chat_model="gpt-4o-mini",
        )

        for kind, mime, expected_cap in (
            ("image", "image/jpeg", "vision"),
            ("audio", "audio/ogg", "transcription"),
        ):
            with self.subTest(kind=kind):
                append_mock = AsyncMock()

                async def fake_resolve(_uid, capability):
                    return [chat_target] if capability == "chat" else []

                with (
                    patch.object(
                        self.agent_service.db,
                        "get_or_create_chat_session",
                        new=AsyncMock(return_value=session),
                    ),
                    patch.object(self.agent_service.db, "append_chat_message", new=append_mock),
                    patch.object(
                        self.agent_service.llm_registry,
                        "resolve_llm_chain",
                        new=AsyncMock(side_effect=fake_resolve),
                    ),
                    patch.object(self.agent_service.MetricsRecorder, "flush", new=AsyncMock()),
                ):
                    with self.assertRaises(self.llm_registry.LLMNotConfiguredError) as ctx:
                        await self.agent_service.handle_message(
                            user_id=uid,
                            channel="web",
                            media=self.agent_service.Media(kind, b"123", mime, "test"),
                        )
                    self.assertEqual(ctx.exception.capability, expected_cap)
                    append_mock.assert_not_awaited()

    async def test_telegram_replies_with_settings_instruction_on_missing_llm(self) -> None:
        uid = uuid4()
        send_mock = AsyncMock()
        update = {
            "update_id": 9999991,
            "message": {
                "chat": {"id": 777, "type": "private"},
                "from": {"first_name": "Alice", "username": "alice"},
                "text": "Gastei 30 reais",
            },
        }
        with (
            patch.object(
                self.telegram_service.db,
                "get_or_create_user_by_identity",
                new=AsyncMock(return_value={"id": uid}),
            ),
            patch.object(self.telegram_service, "send_typing", new=AsyncMock()),
            patch.object(self.telegram_service, "send_message", new=send_mock),
            patch.object(
                self.telegram_service.settings,
                "public_app_url",
                "https://emcache.com.br",
            ),
            patch.object(
                self.telegram_service.agent_service,
                "handle_message",
                new=AsyncMock(side_effect=self.llm_registry.LLMNotConfiguredError("chat")),
            ),
        ):
            await self.telegram_service.process_update(update)

        send_mock.assert_awaited_once()
        reply_text = send_mock.call_args[0][1]
        self.assertIn("https://emcache.com.br/settings", reply_text)
        self.assertIn("/vincular", reply_text)


if __name__ == "__main__":
    unittest.main()
