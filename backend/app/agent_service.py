"""Channel-agnostic agent orchestration.

Entry:  handle_message(user_id, channel, message | media)
Output: AgentResponse(reply, transaction, actions, ...)
"""

import json
import logging
import time
from dataclasses import dataclass, field
from datetime import date
from typing import Any
from uuid import UUID

from langchain.agents import create_agent
from langchain.agents.middleware import ModelFallbackMiddleware
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage

from app import db, financial_service as fs, guardrails, llm_client, llm_registry, observability
from app.config import local_today, settings
from app.llm_metrics import LLMMetricsCallbackHandler, MetricsRecorder
from app.agent_prompt import build_system_prompt
from app.agent_tools import ToolContext, build_tools, dump_result

logger = logging.getLogger(__name__)

RECURSION_LIMIT = 12  # ~5 tool rounds
HISTORY_LIMIT = 20
FALLBACK_REPLY = "Desculpe, tive um problema ao processar sua mensagem. Pode tentar novamente?"
_GUARDRAIL_REFUSALS = {
    guardrails.REFUSAL_OUTPUT_LEAK,
    guardrails.REFUSAL_UNGROUNDED_NUMBERS,
}


@dataclass
class Media:
    kind: str  # 'audio' | 'image'
    data: bytes
    mime_type: str
    filename: str | None = None


@dataclass
class AgentResponse:
    reply: str
    session_id: str
    input_type: str = "text"
    transcript: str | None = None
    transaction: dict[str, Any] | None = None
    actions: list[dict[str, Any]] = field(default_factory=list)
    run_id: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "reply": self.reply,
            "session_id": self.session_id,
            "input_type": self.input_type,
            "transcript": self.transcript,
            "transaction": self.transaction,
            "actions": self.actions,
            "run_id": self.run_id,
        }


async def _normalize_input(
    message: str | None,
    media: Media | None,
    *,
    user_id: UUID | str,
    recorder: MetricsRecorder,
) -> tuple[str, str, str | None]:
    """Return (text_for_llm, input_type, transcript)."""
    text = (message or "").strip()
    if media is None:
        return text, "text", None
    if media.kind == "audio":
        chain = await llm_registry.resolve_llm_chain(user_id, "transcription")
        if not chain:
            raise llm_registry.LLMNotConfiguredError("transcription")
        transcript = await llm_client.transcribe_audio(
            media.data,
            chain=chain,
            recorder=recorder,
            filename=media.filename or "audio.ogg",
            mime_type=media.mime_type,
        )
        wrapped = guardrails.wrap_untrusted_media(transcript) if transcript else ""
        return wrapped, "audio", transcript
    if media.kind == "image":
        chain = await llm_registry.resolve_llm_chain(user_id, "vision")
        if not chain:
            raise llm_registry.LLMNotConfiguredError("vision")
        description = await llm_client.describe_image(
            media.data,
            chain=chain,
            recorder=recorder,
            mime_type=media.mime_type,
            caption=text or None,
        )
        wrapped = guardrails.wrap_untrusted_media(description)
        combined = f"[Imagem de comprovante enviada]\n{wrapped}"
        if text:
            combined += f"\nMensagem do usuário: {text}"
        return combined, "image", description
    raise ValueError(f"Tipo de mídia inválido: {media.kind}")


async def _load_pending(session: dict[str, Any], user_id: UUID | str) -> dict[str, Any] | None:
    pending_id = session.get("pending_transaction_id")
    if not pending_id:
        return None
    tx = await fs.get_manual_transaction(pending_id, user_id=user_id)
    if tx is None or tx["status"] != "pendente":
        await db.set_session_pending_transaction(session["id"], None)
        return None
    return tx


def _history_messages(rows: list[dict[str, Any]]) -> list[BaseMessage]:
    out: list[BaseMessage] = []
    for r in rows:
        role = r["role"]
        content = r.get("content") or ""
        meta = r.get("metadata") or {}
        if role == "assistant":
            if (
                meta.get("is_fallback")
                or meta.get("is_guardrail_block")
                or content.strip() == FALLBACK_REPLY
                or content.strip() in _GUARDRAIL_REFUSALS
            ):
                if out and isinstance(out[-1], HumanMessage):
                    out.pop()
                continue
            out.append(AIMessage(content=content))
        elif role == "user":
            out.append(HumanMessage(content=content))
    return out


def _text_of(message: BaseMessage) -> str:
    content = message.content
    if isinstance(content, str):
        return content.strip()
    return "".join(
        b.get("text", "") if isinstance(b, dict) else str(b) for b in content
    ).strip()


async def _sync_session_pending(
    session_id: UUID | str, ctx: ToolContext, previous_pending_id: str | None
) -> dict[str, Any] | None:
    """Update the session's pending transaction based on what tools touched. Returns final tx."""
    if not ctx.touched_transactions:
        return None
    last = ctx.touched_transactions[-1]
    if last["status"] == "pendente":
        await db.set_session_pending_transaction(session_id, last["id"])
    elif previous_pending_id and str(last["id"]) == previous_pending_id:
        await db.set_session_pending_transaction(session_id, None)
    return last


async def handle_message(
    *,
    user_id: UUID | str,
    channel: str,
    message: str | None = None,
    media: Media | None = None,
    external_session_id: str | None = None,
    today: date | None = None,
) -> AgentResponse:
    """Process one user message and persist run/LLM metrics (never breaks the reply)."""
    recorder = MetricsRecorder(user_id=user_id, channel=channel)
    with observability.bind_log_context(run_id=str(recorder.run_id), channel=channel):
        try:
            response = await _handle(
                recorder=recorder,
                user_id=user_id,
                channel=channel,
                message=message,
                media=media,
                external_session_id=external_session_id,
                today=today,
            )
        except Exception as exc:
            recorder.status = "error"
            recorder.set_error(exc)
            recorder.record_event(
                "reply_final",
                "agent",
                {"status": "error", "error_type": recorder.error_type, "error_message": recorder.error_message},
                status="error",
                duration_ms=int((time.perf_counter() - recorder._t0) * 1000),
            )
            await recorder.flush()
            raise
        await recorder.flush()
        return response


def _block_response(
    *,
    recorder: MetricsRecorder,
    decision: guardrails.GuardrailDecision,
    session_id: UUID | str,
    input_type: str = "text",
    transcript: str | None = None,
) -> AgentResponse:
    recorder.status = "blocked_guardrail"
    recorder.error_type = decision.error_type or "GuardrailViolation:unknown"
    score_info = f" (score={decision.score})" if decision.score is not None else ""
    recorder.error_message = f"Blocked by {decision.rule or decision.category}{score_info}"
    return AgentResponse(
        reply=decision.reply or guardrails.REFUSAL_INJECTION,
        session_id=str(session_id),
        input_type=input_type,
        transcript=transcript,
        run_id=str(recorder.run_id),
    )


async def _handle(
    *,
    recorder: MetricsRecorder,
    user_id: UUID | str,
    channel: str,
    message: str | None,
    media: Media | None,
    external_session_id: str | None,
    today: date | None,
) -> AgentResponse:
    session = await db.get_or_create_chat_session(
        user_id=user_id, channel=channel, external_session_id=external_session_id
    )
    session_id = session["id"]
    recorder.session_id = str(session_id)
    observability.update_log_context(session_id=str(session_id))

    recorder.record_event(
        "input_received",
        "agent",
        {
            "channel": channel,
            "has_media": media is not None,
            "media_kind": media.kind if media else None,
            **({"message_preview": message} if settings.agent_trace_capture_content and message else {}),
        },
    )

    rate_decision = guardrails.check_rate_limit(user_id)
    if not rate_decision.allowed:
        recorder.record_event(
            "guardrail_rate_quota",
            "guardrail",
            {"rule": rate_decision.rule, "category": rate_decision.category},
            status="blocked",
        )
        return _block_response(recorder=recorder, decision=rate_decision, session_id=session_id)

    length_decision = guardrails.check_message_length(message)
    if not length_decision.allowed:
        recorder.record_event(
            "guardrail_rate_quota",
            "guardrail",
            {"rule": length_decision.rule, "category": length_decision.category},
            status="blocked",
        )
        return _block_response(recorder=recorder, decision=length_decision, session_id=session_id)

    quota_decision = await guardrails.check_daily_quota(user_id)
    if not quota_decision.allowed:
        recorder.record_event(
            "guardrail_rate_quota",
            "guardrail",
            {"rule": quota_decision.rule, "category": quota_decision.category},
            status="blocked",
        )
        return _block_response(recorder=recorder, decision=quota_decision, session_id=session_id)

    recorder.record_event("guardrail_rate_quota", "guardrail", {"status": "allowed"})

    chat_chain = await llm_registry.resolve_llm_chain(user_id, "chat")
    if not chat_chain:
        raise llm_registry.LLMNotConfiguredError("chat")

    if media is None and message and message.strip():
        pre_decision = await guardrails.check_input(message.strip(), channel=channel)
        recorder.record_event(
            "guardrail_input",
            "guardrail",
            {
                "source": "text",
                "rule": pre_decision.rule,
                "category": pre_decision.category,
                "score": pre_decision.score,
                "matched_label": pre_decision.matched_label,
                "latency_ms": pre_decision.latency_ms,
            },
            status="ok" if pre_decision.allowed else "blocked",
            duration_ms=pre_decision.latency_ms,
        )
        if not pre_decision.allowed:
            return _block_response(recorder=recorder, decision=pre_decision, session_id=session_id)

    try:
        text, input_type, transcript = await _normalize_input(
            message, media, user_id=user_id, recorder=recorder
        )
    except llm_registry.LLMNotConfiguredError:
        raise
    except (llm_client.LLMError, ValueError) as exc:
        logger.warning("Falha ao processar mídia: %s", exc)
        recorder.status = "error"
        recorder.set_error(exc)
        return AgentResponse(
            reply="Não consegui entender o arquivo enviado. Pode mandar em texto?",
            session_id=str(session_id),
            run_id=str(recorder.run_id),
        )
    recorder.input_type = input_type
    if not text:
        return AgentResponse(
            reply="Não recebi nenhum conteúdo. Pode repetir?",
            session_id=str(session_id),
            run_id=str(recorder.run_id),
        )

    scan_text = (
        "\n".join(part for part in (transcript, (message or "").strip()) if part)
        if media is not None
        else text
    )
    if media is not None:
        media_decision = await guardrails.check_input(scan_text, channel=channel)
        recorder.record_event(
            "guardrail_input",
            "guardrail",
            {
                "source": "media",
                "rule": media_decision.rule,
                "category": media_decision.category,
                "score": media_decision.score,
                "matched_label": media_decision.matched_label,
                "latency_ms": media_decision.latency_ms,
            },
            status="ok" if media_decision.allowed else "blocked",
            duration_ms=media_decision.latency_ms,
        )
        if not media_decision.allowed:
            return _block_response(
                recorder=recorder,
                decision=media_decision,
                session_id=session_id,
                input_type=input_type,
                transcript=transcript,
            )

    pending = await _load_pending(session, user_id)
    history = await db.list_chat_messages(session_id, limit=HISTORY_LIMIT)
    institutions = await db.list_institutions()

    canary_token = guardrails.generate_canary_token()
    recorder.add_secret(canary_token)
    system = build_system_prompt(
        today=today or local_today(),
        institutions=institutions,
        pending=pending,
        canary_token=canary_token,
    )
    history_messages = _history_messages(history)
    messages: list[BaseMessage] = [*history_messages, HumanMessage(content=text)]

    recorder.record_event(
        "context_built",
        "agent",
        {
            "history_total": len(history),
            "history_kept": len(history_messages),
            "history_filtered": len(history) - len(history_messages),
            "has_pending_tx": pending is not None,
            "models_chain": [f"{t.provider}:{t.model_for('chat')}" for t in chat_chain],
        },
    )

    await db.append_chat_message(
        session_id=session_id,
        user_id=user_id,
        role="user",
        content=text,
        channel=channel,
        input_type=input_type,
    )

    pending_id = str(pending["id"]) if pending else None
    ctx = ToolContext(
        user_id=user_id,
        channel=channel,
        input_type=input_type,
        raw_input=text,
        pending_transaction_id=pending_id,
    )
    actions: list[dict[str, Any]] = []
    new_messages: list[BaseMessage] = []
    reply = ""
    had_exception = False
    used_fallback = False
    used_guardrail_block = False

    agent = None
    invoke_config = {
        "recursion_limit": RECURSION_LIMIT,
        "run_name": "otto_agent",
        "callbacks": [LLMMetricsCallbackHandler(recorder)],
    }

    def _extract_turn_output(msgs: list[BaseMessage]) -> tuple[list[dict[str, Any]], str]:
        turn_actions: list[dict[str, Any]] = []
        turn_reply = ""
        for m in msgs:
            if isinstance(m, ToolMessage):
                turn_actions.append({"tool": m.name, "ok": '"error"' not in str(m.content)})
        for m in reversed(msgs):
            if isinstance(m, AIMessage) and not m.tool_calls:
                turn_reply = _text_of(m)
                break
        return turn_actions, turn_reply

    try:
        models = [llm_client.build_chat_model(t, "chat", index=i) for i, t in enumerate(chat_chain)]
        middleware = [ModelFallbackMiddleware(*models[1:])] if len(models) > 1 else []
        agent = create_agent(
            models[0],
            tools=build_tools(ctx),
            system_prompt=system,
            middleware=middleware,
        )
        result = await agent.ainvoke({"messages": messages}, config=invoke_config)
        new_messages = result["messages"][len(messages):]
        actions, reply = _extract_turn_output(new_messages)
    except Exception as exc:
        logger.exception("Erro na execução do agente")
        recorder.set_error(exc)
        had_exception = True
        reply = ""

    if reply:
        raw_reply = reply
        reply, leak_rule = guardrails.sanitize_output(reply, canary_token=canary_token)
        grounded = True
        grounding_details: dict[str, Any] = {}
        if not leak_rule:
            history_user_texts = [
                _text_of(m) for m in history_messages if isinstance(m, HumanMessage)
            ]
            history_assistant_texts = [
                _text_of(m) for m in history_messages if isinstance(m, AIMessage)
            ]
            reply, grounded, grounding_details = guardrails.verify_numeric_grounding_detailed(
                reply,
                actions=actions,
                has_pending=pending is not None,
                user_input=scan_text,
                history_user_texts=history_user_texts,
                history_assistant_texts=history_assistant_texts,
            )
            if not grounded and not actions and agent is not None:
                recorder.record_event(
                    "guardrail_output_retry",
                    "guardrail",
                    {
                        **grounding_details,
                        **({"raw_reply_preview": raw_reply} if settings.agent_trace_capture_content else {}),
                    },
                    status="retry",
                )
                retry_messages: list[BaseMessage] = [
                    *messages,
                    AIMessage(content=raw_reply),
                    HumanMessage(
                        content=(
                            "ERRO INTERNO: Você respondeu com valores em R$ sem consultar nenhuma "
                            "ferramenta. Chame agora a ferramenta de consulta adequada "
                            "(get_spending_by_category, get_spending_by_institution ou get_period_summary) "
                            "com o período correto antes de responder."
                        )
                    ),
                ]
                try:
                    retry_result = await agent.ainvoke({"messages": retry_messages}, config=invoke_config)
                    retry_new = retry_result["messages"][len(retry_messages):]
                    retry_actions, retry_reply = _extract_turn_output(retry_new)
                    actions.extend(retry_actions)
                    if retry_reply:
                        raw_reply = retry_reply
                        reply, leak_rule = guardrails.sanitize_output(
                            retry_reply, canary_token=canary_token
                        )
                        if not leak_rule:
                            reply, grounded, grounding_details = (
                                guardrails.verify_numeric_grounding_detailed(
                                    reply,
                                    actions=actions,
                                    has_pending=pending is not None,
                                    user_input=scan_text,
                                    history_user_texts=history_user_texts,
                                    history_assistant_texts=history_assistant_texts,
                                )
                            )
                    else:
                        new_messages = retry_new
                        reply = ""
                except Exception as exc:
                    logger.exception("Erro no retry corretivo do agente")
                    recorder.set_error(exc)
                    had_exception = True
                    reply = ""

        if reply:
            if leak_rule:
                used_guardrail_block = True
                recorder.status = "blocked_guardrail"
                recorder.error_type = f"GuardrailViolation:{leak_rule}"
                recorder.error_message = f"Output blocked by {leak_rule}"
            elif not grounded:
                used_guardrail_block = True
                recorder.status = "blocked_guardrail"
                recorder.error_type = "GuardrailViolation:numeric_grounding"
                recorder.error_message = "Ungrounded monetary value in output"
            recorder.record_event(
                "guardrail_output",
                "guardrail",
                {
                    "leak_rule": leak_rule,
                    "grounded": grounded,
                    **grounding_details,
                    **({"raw_reply_preview": raw_reply} if settings.agent_trace_capture_content else {}),
                },
                status="blocked" if used_guardrail_block else "ok",
            )

    if not reply:
        if not had_exception:
            last_msg = new_messages[-1] if new_messages else None
            last_meta = getattr(last_msg, "response_metadata", None) if last_msg else None
            last_tools = getattr(last_msg, "tool_calls", None) if last_msg else None
            logger.warning(
                "Agente retornou resposta vazia sem exceção (new_messages=%d, last_type=%s, finish_reason=%s, tool_calls=%d)",
                len(new_messages),
                type(last_msg).__name__ if last_msg else None,
                last_meta.get("finish_reason") if isinstance(last_meta, dict) else None,
                len(last_tools) if isinstance(last_tools, list) else 0,
            )
        reply = FALLBACK_REPLY
        used_fallback = True
        recorder.status = "fallback_reply"

    tx = await _sync_session_pending(session_id, ctx, pending_id)
    if tx:
        recorder.transaction_id = str(tx["id"])
    tx_meta = (
        {
            "id": str(tx["id"]),
            "status": tx["status"],
            "dados_faltantes": tx["dados_faltantes"] or [],
        }
        if tx
        else None
    )
    await db.append_chat_message(
        session_id=session_id,
        user_id=user_id,
        role="assistant",
        content=reply,
        channel=channel,
        metadata={
            "run_id": str(recorder.run_id),
            "actions": actions,
            "transaction": tx_meta,
            **({"is_fallback": True} if used_fallback else {}),
            **({"is_guardrail_block": True} if used_guardrail_block else {}),
        },
    )

    total_latency_ms = int((time.perf_counter() - recorder._t0) * 1000)
    recorder.record_event(
        "reply_final",
        "agent",
        {
            "status": recorder.status,
            "used_fallback": used_fallback,
            "used_guardrail_block": used_guardrail_block,
            "tools_used": recorder.tools_used,
            "latency_ms": total_latency_ms,
            **({"reply_preview": reply} if settings.agent_trace_capture_content else {}),
        },
        status=recorder.status,
        duration_ms=total_latency_ms,
    )

    return AgentResponse(
        reply=reply,
        session_id=str(session_id),
        input_type=input_type,
        transcript=transcript,
        transaction=json.loads(dump_result(tx)) if tx else None,
        actions=actions,
        run_id=str(recorder.run_id),
    )
