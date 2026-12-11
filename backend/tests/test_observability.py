"""Tests for structured logging, correlation, redaction, and persistent agent tracing."""

import json
import logging
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, LLMResult

from app import agent_service, guardrails, llm_registry, metrics_service, observability
from app.config import settings
from app.llm_metrics import LLMMetricsCallbackHandler, MetricsRecorder


class TestObservability(unittest.IsolatedAsyncioTestCase):
    def test_json_logging_correlation_and_rotating_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            log_path = Path(tmpdir) / "nested" / "backend.log"
            observability.setup_logging(
                level="INFO",
                log_format="json",
                log_file_path=str(log_path),
                max_bytes=10_000,
                backup_count=2,
            )
            try:
                test_logger = logging.getLogger("emcache.test.obs")
                with observability.bind_log_context(
                    request_id="req-001",
                    run_id="run-002",
                    session_id="sess-003",
                    channel="web",
                ):
                    test_logger.info("Mensagem de teste com sk-1234567890abcdefghijklmnop")

                for h in logging.getLogger().handlers:
                    h.flush()

                content = log_path.read_text(encoding="utf-8").strip().splitlines()
                self.assertEqual(len(content), 1)
                record = json.loads(content[0])
                self.assertEqual(record["request_id"], "req-001")
                self.assertEqual(record["run_id"], "run-002")
                self.assertEqual(record["session_id"], "sess-003")
                self.assertEqual(record["channel"], "web")
                self.assertIn("[REDACTED]", record["message"])
                self.assertNotIn("sk-1234567890", record["message"])
            finally:
                observability.setup_logging(level="INFO", log_format="text", log_file_path="")

    def test_redact_sensitive_nested_and_truncation(self) -> None:
        canary = "OTTO-CANARY-ABCDEF123456"
        data = {
            "api_key": "should_hide",
            "access_token": "secret_access",
            "prompt_tokens": 120,
            "completion_tokens": 45,
            "total_tokens": 165,
            "nested": [
                {"authorization": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"},
                {"text": f"segredo {canary} e AIzaSyD12345678901234567890123456789012"},
                {"long": "x" * 100},
            ],
        }
        redacted = observability.redact_sensitive(data, extra_secrets=(canary,), max_chars=30)
        self.assertEqual(redacted["api_key"], "[REDACTED]")
        self.assertEqual(redacted["access_token"], "[REDACTED]")
        self.assertEqual(redacted["prompt_tokens"], 120)
        self.assertEqual(redacted["completion_tokens"], 45)
        self.assertEqual(redacted["total_tokens"], 165)
        self.assertEqual(redacted["nested"][0]["authorization"], "[REDACTED]")
        self.assertNotIn(canary, redacted["nested"][1]["text"])
        self.assertNotIn("AIzaSy", redacted["nested"][1]["text"])
        self.assertTrue(redacted["nested"][2]["long"].endswith("... [truncated]"))
        self.assertLessEqual(len(redacted["nested"][2]["long"]), 30 + len("... [truncated]"))

    async def test_callback_captures_llm_and_tool_timeline(self) -> None:
        recorder = MetricsRecorder(user_id=uuid4(), channel="web")
        handler = LLMMetricsCallbackHandler(recorder)

        llm_run_id = uuid4()
        await handler.on_chat_model_start(
            {},
            [[HumanMessage(content="Quanto gastei no mercado?")]],
            run_id=llm_run_id,
            metadata={"provider": "openai", "model": "gpt-4o-mini", "target_index": 0},
        )
        ai_msg = AIMessage(
            content="",
            tool_calls=[{"id": "tc1", "name": "get_spending_by_category", "args": {"month": "2026-12"}}],
            usage_metadata={"input_tokens": 100, "output_tokens": 25, "total_tokens": 125},
            response_metadata={"finish_reason": "tool_calls"},
        )
        await handler.on_llm_end(
            LLMResult(generations=[[ChatGeneration(message=ai_msg)]]),
            run_id=llm_run_id,
        )

        tool_run_id = uuid4()
        await handler.on_tool_start(
            {"name": "get_spending_by_category"},
            '{"month": "2026-12"}',
            run_id=tool_run_id,
            name="get_spending_by_category",
        )
        await handler.on_tool_end(
            '{"rows": [{"category": "Mercado", "total_cents": 15000}], "total_cents": 15000}',
            run_id=tool_run_id,
        )

        stages = [ev["stage"] for ev in recorder.events]
        self.assertEqual(stages, ["llm_call_start", "llm_call_end", "tool_start", "tool_end"])
        self.assertEqual(recorder.events[1]["payload"]["tool_calls"][0]["args"], {"month": "2026-12"})
        self.assertEqual(recorder.events[3]["payload"]["rows_count"], 1)
        self.assertEqual(recorder.events[3]["payload"]["total_cents"], 15000)

    async def test_trace_respects_capture_content_false(self) -> None:
        recorder = MetricsRecorder(user_id=uuid4(), channel="web")
        handler = LLMMetricsCallbackHandler(recorder)
        llm_run_id = uuid4()
        with patch.object(settings, "agent_trace_capture_content", False):
            await handler.on_chat_model_start(
                {},
                [[HumanMessage(content="Texto confidencial")]],
                run_id=llm_run_id,
                metadata={"provider": "openai", "model": "gpt-4o-mini"},
            )
            ai_msg = AIMessage(content="Resposta confidencial")
            await handler.on_llm_end(
                LLMResult(generations=[[ChatGeneration(message=ai_msg)]]),
                run_id=llm_run_id,
            )
        self.assertNotIn("last_message_preview", recorder.events[0]["payload"])
        self.assertNotIn("text_preview", recorder.events[1]["payload"])

    async def test_agent_service_captures_preblock_raw_reply_and_run_id(self) -> None:
        guardrails.rate_limiter.reset()
        user_id = uuid4()
        session_id = uuid4()
        fake_target = llm_registry.LLMTarget(
            provider="openai",
            base_url="https://api.openai.com/v1",
            api_key="sk-test",
            chat_model="gpt-4o-mini",
            config_id=uuid4(),
        )

        fake_agent = MagicMock()
        fake_agent.ainvoke = AsyncMock(
            side_effect=[
                {
                    "messages": [
                        HumanMessage(content="Quanto gastei hoje?"),
                        AIMessage(content="Você gastou R$ 999,99 hoje."),
                    ]
                },
                {
                    "messages": [
                        HumanMessage(content="Quanto gastei hoje?"),
                        AIMessage(content="Você gastou R$ 999,99 hoje."),
                        HumanMessage(content="ERRO INTERNO"),
                        AIMessage(content="Você gastou R$ 999,99 hoje."),
                    ]
                },
            ]
        )

        captured_recorders: list[MetricsRecorder] = []
        orig_flush = MetricsRecorder.flush

        async def spy_flush(self: MetricsRecorder) -> None:
            captured_recorders.append(self)

        with (
            patch.object(agent_service.db, "get_or_create_chat_session", AsyncMock(return_value={"id": session_id, "pending_transaction_id": None})),
            patch.object(agent_service.db, "list_chat_messages", AsyncMock(return_value=[])),
            patch.object(agent_service.db, "list_institutions", AsyncMock(return_value=[])),
            patch.object(agent_service.db, "append_chat_message", AsyncMock()) as mock_append,
            patch.object(agent_service.llm_registry, "resolve_llm_chain", AsyncMock(return_value=[fake_target])),
            patch.object(agent_service.llm_client, "build_chat_model", return_value=MagicMock()),
            patch.object(agent_service, "create_agent", return_value=fake_agent),
            patch.object(guardrails, "check_daily_quota", AsyncMock(return_value=guardrails.GuardrailDecision(allowed=True))),
            patch.object(guardrails, "scan_semantic_guardrail", AsyncMock(return_value=guardrails.GuardrailDecision(allowed=True, category="safe", score=0.1))),
            patch.object(MetricsRecorder, "flush", spy_flush),
        ):
            resp = await agent_service.handle_message(
                user_id=user_id,
                channel="web",
                message="Quanto gastei hoje?",
            )

        self.assertEqual(resp.reply, guardrails.REFUSAL_UNGROUNDED_NUMBERS)
        self.assertIsNotNone(resp.run_id)
        self.assertEqual(len(captured_recorders), 1)
        rec = captured_recorders[0]
        self.assertEqual(rec.status, "blocked_guardrail")
        retry_events = [e for e in rec.events if e["stage"] == "guardrail_output_retry"]
        self.assertEqual(len(retry_events), 1)
        guardrail_out = [e for e in rec.events if e["stage"] == "guardrail_output"]
        self.assertEqual(len(guardrail_out), 1)
        self.assertEqual(guardrail_out[0]["status"], "blocked")
        self.assertIn("R$ 999,99", guardrail_out[0]["payload"]["raw_reply_preview"])
        self.assertEqual(guardrail_out[0]["payload"]["ungrounded_amounts"], ["999,99"])

        assistant_meta = mock_append.call_args_list[-1].kwargs["metadata"]
        self.assertEqual(assistant_meta["run_id"], resp.run_id)
        self.assertTrue(assistant_meta["is_guardrail_block"])

    async def test_agent_service_recovers_with_retry_when_tool_is_called(self) -> None:
        guardrails.rate_limiter.reset()
        user_id = uuid4()
        session_id = uuid4()
        fake_target = llm_registry.LLMTarget(
            provider="openai",
            base_url="https://api.openai.com/v1",
            api_key="sk-test",
            chat_model="gpt-4o-mini",
            config_id=uuid4(),
        )

        fake_agent = MagicMock()
        fake_agent.ainvoke = AsyncMock(
            side_effect=[
                {
                    "messages": [
                        HumanMessage(content="Detalhe por categoria"),
                        AIMessage(content="Alimentação: R$ 500,00"),
                    ]
                },
                {
                    "messages": [
                        HumanMessage(content="Detalhe por categoria"),
                        AIMessage(content="Alimentação: R$ 500,00"),
                        HumanMessage(content="ERRO INTERNO"),
                        ToolMessage(
                            content='{"rows": [{"categoria": "Alimentação", "total_cents": 12345}]}',
                            name="get_spending_by_category",
                            tool_call_id="tc1",
                        ),
                        AIMessage(content="Alimentação: R$ 123,45"),
                    ]
                },
            ]
        )

        captured_recorders: list[MetricsRecorder] = []

        async def spy_flush(self: MetricsRecorder) -> None:
            captured_recorders.append(self)

        with (
            patch.object(agent_service.db, "get_or_create_chat_session", AsyncMock(return_value={"id": session_id, "pending_transaction_id": None})),
            patch.object(agent_service.db, "list_chat_messages", AsyncMock(return_value=[])),
            patch.object(agent_service.db, "list_institutions", AsyncMock(return_value=[])),
            patch.object(agent_service.db, "append_chat_message", AsyncMock()),
            patch.object(agent_service.llm_registry, "resolve_llm_chain", AsyncMock(return_value=[fake_target])),
            patch.object(agent_service.llm_client, "build_chat_model", return_value=MagicMock()),
            patch.object(agent_service, "create_agent", return_value=fake_agent),
            patch.object(guardrails, "check_daily_quota", AsyncMock(return_value=guardrails.GuardrailDecision(allowed=True))),
            patch.object(guardrails, "scan_semantic_guardrail", AsyncMock(return_value=guardrails.GuardrailDecision(allowed=True, category="safe", score=0.1))),
            patch.object(MetricsRecorder, "flush", spy_flush),
        ):
            resp = await agent_service.handle_message(
                user_id=user_id,
                channel="web",
                message="Detalhe por categoria",
            )

        self.assertEqual(resp.reply, "Alimentação: R$ 123,45")
        self.assertEqual(resp.actions, [{"tool": "get_spending_by_category", "ok": True}])
        rec = captured_recorders[0]
        self.assertEqual(rec.status, "success")
        self.assertEqual([e["stage"] for e in rec.events if e["stage"] == "guardrail_output_retry"], ["guardrail_output_retry"])
        self.assertEqual([e["status"] for e in rec.events if e["stage"] == "guardrail_output"], ["ok"])

    async def test_metrics_recorder_flush_is_fail_open(self) -> None:
        recorder = MetricsRecorder(user_id=uuid4(), channel="web")
        recorder.record_event("input_received", "agent", {"channel": "web"})
        with patch.object(recorder, "_flush", AsyncMock(side_effect=RuntimeError("db down"))):
            await recorder.flush()  # must not raise

    async def test_metrics_service_get_run_detail_returns_none_when_missing(self) -> None:
        with patch.object(metrics_service, "_fetch", AsyncMock(return_value={})):
            detail = await metrics_service.get_run_detail(uuid4(), user_id=uuid4())
        self.assertIsNone(detail)
