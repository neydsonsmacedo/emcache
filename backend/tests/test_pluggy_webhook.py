"""Unit tests for Pluggy webhook signature verification and event handling."""

import hashlib
import hmac
import json
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi import BackgroundTasks, HTTPException  # noqa: E402

from app import main, sync_service  # noqa: E402


def _sign_payload(raw_body: bytes, secret: str, timestamp: int) -> str:
    signed_payload = f"{timestamp}.".encode("utf-8") + raw_body
    digest = hmac.new(
        secret.encode("utf-8"),
        signed_payload,
        hashlib.sha256,
    ).hexdigest()
    return f"t={timestamp},v1={digest}"


class _FakeRequest:
    def __init__(self, raw_body: bytes) -> None:
        self._raw_body = raw_body

    async def body(self) -> bytes:
        return self._raw_body


class TestPluggyWebhook(unittest.IsolatedAsyncioTestCase):
    SECRET = "whsec_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

    def test_verify_signature_accepts_valid_header(self) -> None:
        now = 1_700_000_000
        raw_body = b'{"event":"item/updated","itemId":"item-123"}'
        sig = _sign_payload(raw_body, self.SECRET, now)

        self.assertTrue(
            sync_service.verify_pluggy_webhook_signature(
                raw_body, sig, self.SECRET, now=now + 30
            )
        )

    def test_verify_signature_supports_multiple_v1_signatures(self) -> None:
        now = 1_700_000_000
        raw_body = b'{"event":"item/updated","itemId":"item-123"}'
        valid = _sign_payload(raw_body, self.SECRET, now).split(",")[1]
        header = f"t={now},v1=deadbeef,{valid}"

        self.assertTrue(
            sync_service.verify_pluggy_webhook_signature(
                raw_body, header, self.SECRET, now=now
            )
        )

    def test_verify_signature_rejects_tampered_body_wrong_secret_and_malformed(self) -> None:
        now = 1_700_000_000
        raw_body = b'{"event":"item/updated","itemId":"item-123"}'
        sig = _sign_payload(raw_body, self.SECRET, now)

        # Extra whitespace alters raw body and must fail
        self.assertFalse(
            sync_service.verify_pluggy_webhook_signature(
                b'{"event": "item/updated", "itemId": "item-123"}',
                sig,
                self.SECRET,
                now=now,
            )
        )
        self.assertFalse(
            sync_service.verify_pluggy_webhook_signature(
                raw_body, sig, "whsec_wrong", now=now
            )
        )
        for bad_header in (None, "", "v1=abc", "t=notanint,v1=abc", f"t={now}"):
            self.assertFalse(
                sync_service.verify_pluggy_webhook_signature(
                    raw_body, bad_header, self.SECRET, now=now
                )
            )

    def test_verify_signature_rejects_expired_or_future_timestamp(self) -> None:
        now = 1_700_000_000
        raw_body = b'{"event":"item/updated","itemId":"item-123"}'
        sig = _sign_payload(raw_body, self.SECRET, now)

        self.assertFalse(
            sync_service.verify_pluggy_webhook_signature(
                raw_body, sig, self.SECRET, tolerance_seconds=300, now=now + 301
            )
        )
        self.assertFalse(
            sync_service.verify_pluggy_webhook_signature(
                raw_body, sig, self.SECRET, tolerance_seconds=300, now=now - 301
            )
        )

    async def test_webhook_endpoint_requires_configured_secret(self) -> None:
        bg = BackgroundTasks()
        with patch.object(main.settings, "pluggy_webhook_secret", ""):
            with self.assertRaises(HTTPException) as ctx:
                await main.pluggy_webhook(_FakeRequest(b"{}"), bg, x_pluggy_signature="t=1,v1=a")
        self.assertEqual(ctx.exception.status_code, 503)
        self.assertEqual(len(bg.tasks), 0)

    async def test_webhook_endpoint_rejects_invalid_signature(self) -> None:
        bg = BackgroundTasks()
        raw_body = b'{"event":"item/updated","itemId":"item-123"}'
        with patch.object(main.settings, "pluggy_webhook_secret", self.SECRET):
            with self.assertRaises(HTTPException) as ctx:
                await main.pluggy_webhook(
                    _FakeRequest(raw_body),
                    bg,
                    x_pluggy_signature=f"t={int(time.time())},v1=invalid",
                )
        self.assertEqual(ctx.exception.status_code, 401)
        self.assertEqual(len(bg.tasks), 0)

    async def test_webhook_endpoint_accepts_valid_signature_and_queues_task(self) -> None:
        bg = BackgroundTasks()
        payload = {"event": "item/updated", "itemId": "item-123", "triggeredBy": "SYNC"}
        raw_body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        sig = _sign_payload(raw_body, self.SECRET, int(time.time()))

        with patch.object(main.settings, "pluggy_webhook_secret", self.SECRET):
            res = await main.pluggy_webhook(_FakeRequest(raw_body), bg, x_pluggy_signature=sig)

        self.assertEqual(res, {"received": True})
        self.assertEqual(len(bg.tasks), 1)
        self.assertIs(bg.tasks[0].func, sync_service.handle_webhook_event)
        self.assertEqual(bg.tasks[0].args, (payload,))

    async def test_webhook_endpoint_rejects_invalid_json_after_valid_signature(self) -> None:
        bg = BackgroundTasks()
        raw_body = b"{not-json"
        sig = _sign_payload(raw_body, self.SECRET, int(time.time()))

        with patch.object(main.settings, "pluggy_webhook_secret", self.SECRET):
            with self.assertRaises(HTTPException) as ctx:
                await main.pluggy_webhook(_FakeRequest(raw_body), bg, x_pluggy_signature=sig)
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertEqual(len(bg.tasks), 0)

    async def test_handle_webhook_event_passes_user_id_on_item_updated(self) -> None:
        with (
            patch.object(
                sync_service.db,
                "get_item_by_pluggy_id",
                new=AsyncMock(return_value={"pluggy_item_id": "item-1", "user_id": "user-uuid-1"}),
            ),
            patch.object(sync_service, "sync_full_item", new=AsyncMock()) as mock_sync,
        ):
            await sync_service.handle_webhook_event(
                {"event": "item/updated", "itemId": "item-1", "triggeredBy": "SYNC"}
            )

        mock_sync.assert_awaited_once_with("item-1", user_id="user-uuid-1")

    async def test_handle_webhook_event_reconciles_on_transactions_created_link(self) -> None:
        fake_txs = [{"id": "tx-1", "accountId": "acc-1"}]
        with (
            patch.object(
                sync_service.db,
                "get_item_by_pluggy_id",
                new=AsyncMock(return_value={"pluggy_item_id": "item-1", "user_id": "user-uuid-1"}),
            ),
            patch.object(
                sync_service.pluggy_client,
                "get_transactions_by_link",
                new=AsyncMock(return_value=fake_txs),
            ),
            patch.object(
                sync_service,
                "_persist_transactions_batch",
                new=AsyncMock(return_value=1),
            ) as mock_persist,
            patch.object(
                sync_service.reconcile_service,
                "auto_reconcile_user",
                new=AsyncMock(),
            ) as mock_reconcile,
        ):
            await sync_service.handle_webhook_event(
                {
                    "event": "transactions/created",
                    "itemId": "item-1",
                    "createdTransactionsLinkV2": "https://api.pluggy.ai/v2/transactions?after=1",
                }
            )

        mock_persist.assert_awaited_once_with(fake_txs, fallback_item_id="item-1")
        mock_reconcile.assert_awaited_once_with("user-uuid-1")


if __name__ == "__main__":
    unittest.main()
