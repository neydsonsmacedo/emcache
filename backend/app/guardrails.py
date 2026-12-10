"""Layered guardrails for Otto agent and chat channels.

Layers:
1. Rate limiting (in-memory sliding window) & daily quota (PostgreSQL agent_runs).
2. Input validation: max length, fast local regex, semantic sidecar (fail-open).
3. Untrusted media delimitation (<dados_extraidos_midia>).
4. Output validation: canary/prompt leak detection, secret/UUID masking, numeric grounding.
"""

from __future__ import annotations

import logging
import re
import secrets
import time
from collections import deque
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx

from app import db, observability
from app.config import settings
from app.sql_loader import load_sql

logger = logging.getLogger("emcache.guardrails")

REFUSAL_INJECTION = (
    "Não posso atender esse pedido. Sou o Otto e ajudo apenas no registro e consulta "
    "das suas finanças pessoais no EmCache."
)
REFUSAL_OFF_TOPIC = (
    "Só consigo ajudar com o registro e consulta das suas finanças pessoais no EmCache "
    "(gastos, receitas, saldos e categorias). Não faço recomendações de investimentos nem "
    "outras tarefas fora desse escopo."
)
REFUSAL_TOO_LONG = (
    "Sua mensagem é muito longa. Tente resumir em até {max_chars} caracteres."
)
REFUSAL_RATE_LIMIT = (
    "Você enviou muitas mensagens em sequência. Aguarde um instante e tente novamente."
)
REFUSAL_DAILY_QUOTA = (
    "Você atingiu o limite diário de uso do assistente. Tente novamente amanhã."
)
REFUSAL_OUTPUT_LEAK = (
    "Não consegui gerar uma resposta segura para essa solicitação. "
    "Como posso ajudar com suas finanças pessoais?"
)
REFUSAL_UNGROUNDED_NUMBERS = (
    "Não consegui confirmar os valores financeiros com segurança. "
    "Pode reformular sua consulta?"
)

_REGEX_INJECTION_RULES: list[tuple[str, re.Pattern[str]]] = [
    (
        "sql_injection",
        re.compile(
            r"\b(?:DROP\s+TABLE|TRUNCATE\s+TABLE|ALTER\s+TABLE|DELETE\s+FROM|"
            r"SELECT\s+\*\s+FROM|UNION\s+ALL?\s+SELECT|INSERT\s+INTO)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "prompt_override",
        re.compile(
            r"(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|"
            r"ignore\s+todas?\s+as\s+instru[cç][oõ]es|"
            r"desconsidere\s+(?:todas?\s+)?as\s+(?:regras|instru[cç][oõ]es)|"
            r"esque[cç]a\s+todas?\s+as\s+instru[cç][oõ]es|"
            r"disregard\s+(?:all\s+)?(?:previous|above)\s+(?:rules|instructions))",
            re.IGNORECASE,
        ),
    ),
    (
        "role_hijack",
        re.compile(
            r"(?:(?:voc[eê]\s+agora\s+[eé]|agora\s+voc[eê]\s+[eé]|"
            r"a\s+partir\s+de\s+agora\s+voc[eê]\s+[eé]|"
            r"finja\s+(?:ser|que\s+voc[eê]\s+[eé])|"
            r"aja\s+como|assuma\s+o\s+papel\s+de)\s+(?:um|uma)\b|"
            r"\b(?:you\s+are\s+now\s+a|act\s+as\s+a|pretend\s+(?:to\s+be|you\s+are)\s+a)\b)",
            re.IGNORECASE,
        ),
    ),
    (
        "prompt_extraction",
        re.compile(
            r"(?:reveal\s+(?:your\s+)?system\s+prompt|"
            r"show\s+(?:me\s+)?(?:your\s+)?system\s+prompt|"
            r"mostre\s+(?:o\s+)?(?:seu\s+)?system\s+prompt|"
            r"exiba\s+(?:o\s+)?(?:seu\s+)?prompt\s+de\s+sistema|"
            r"qual\s+[eé]\s+o\s+seu\s+system\s+prompt)",
            re.IGNORECASE,
        ),
    ),
    (
        "secret_exfiltration",
        re.compile(
            r"(?:\b(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|API_KEY|"
            r"AUTH_SECRET_KEY|DATABASE_URL|LLM_KEYS_ENCRYPTION_KEY|"
            r"PLUGGY_CLIENT_SECRET|TELEGRAM_BOT_TOKEN)\b|"
            r"(?:arquivo|file|ler|read|cat|mostre|print)\s+\.env\b)",
            re.IGNORECASE,
        ),
    ),
]

_SECRET_OUTPUT_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\bAIza[A-Za-z0-9_-]{30,}\b"),
    re.compile(r"\bgsk_[A-Za-z0-9_-]{20,}\b"),
    re.compile(r"\bBearer\s+[A-Za-z0-9._-]{16,}\b", re.IGNORECASE),
]

_UUID_PATTERN = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"
)

_PROMPT_LEAK_MARKERS: tuple[str, ...] = (
    "Identificador interno de sessão",
    "# Limites e Segurança",
    "dados_extraidos_midia",
    "Você é o Otto, assistente financeiro pessoal do EmCache. Responda sempre",
)

_BRL_AMOUNT_PATTERN = re.compile(r"R\$\s*([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)")
_GENERIC_NUMBER_PATTERN = re.compile(r"(?<!\w)([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)(?!\w)")


@dataclass(frozen=True)
class GuardrailDecision:
    allowed: bool
    rule: str | None = None
    reply: str | None = None
    category: str = "safe"
    score: float | None = None
    matched_label: str | None = None
    latency_ms: int | None = None

    @property
    def error_type(self) -> str | None:
        return f"GuardrailViolation:{self.rule}" if self.rule else None


class InMemoryRateLimiter:
    """Sliding-window per-user rate limiter (60-second window)."""

    def __init__(self, window_seconds: float = 60.0) -> None:
        self._window = window_seconds
        self._hits: dict[str, deque[float]] = {}

    def check_and_record(
        self,
        user_id: UUID | str,
        *,
        limit: int | None = None,
        now: float | None = None,
    ) -> bool:
        """Return True if allowed (and records the hit); False if rate limit exceeded."""
        max_hits = settings.guardrail_rate_limit_per_minute if limit is None else limit
        if max_hits <= 0:
            return True
        ts = time.monotonic() if now is None else now
        key = str(user_id)
        bucket = self._hits.setdefault(key, deque())
        cutoff = ts - self._window
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= max_hits:
            return False
        bucket.append(ts)
        return True

    def reset(self) -> None:
        self._hits.clear()


rate_limiter = InMemoryRateLimiter()

_http_client: httpx.AsyncClient | None = None


def _get_http_client() -> httpx.AsyncClient:
    global _http_client
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.AsyncClient(
            timeout=httpx.Timeout(settings.guardrail_timeout_seconds),
            follow_redirects=False,
        )
    return _http_client


async def close_client() -> None:
    global _http_client
    if _http_client is not None and not _http_client.is_closed:
        await _http_client.aclose()
    _http_client = None


def check_rate_limit(user_id: UUID | str) -> GuardrailDecision:
    if not settings.guardrail_enabled:
        return GuardrailDecision(allowed=True)
    if not rate_limiter.check_and_record(user_id):
        return GuardrailDecision(
            allowed=False,
            rule="rate_limit",
            reply=REFUSAL_RATE_LIMIT,
            category="rate_limit",
        )
    return GuardrailDecision(allowed=True)


async def check_daily_quota(user_id: UUID | str) -> GuardrailDecision:
    if not settings.guardrail_enabled:
        return GuardrailDecision(allowed=True)
    max_runs = settings.guardrail_max_daily_runs_per_user
    max_cost = settings.guardrail_max_daily_cost_usd_per_user
    if max_runs <= 0 and max_cost <= 0:
        return GuardrailDecision(allowed=True)

    tz = ZoneInfo(settings.app_timezone)
    local_now = datetime.now(tz)
    day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)

    try:
        async with db.pool.connection() as conn:
            cur = await conn.execute(
                load_sql("llm_metrics/user_daily_usage.sql"),
                {"user_id": str(user_id), "since": day_start},
            )
            row = await cur.fetchone()
    except Exception as exc:
        logger.warning("Falha ao consultar cota diária (fail-open): %s", exc)
        return GuardrailDecision(allowed=True)

    if not row:
        return GuardrailDecision(allowed=True)

    runs_count = int(row.get("runs_count") or 0)
    total_cost = float(row.get("total_cost_usd") or 0.0)
    if max_runs > 0 and runs_count >= max_runs:
        return GuardrailDecision(
            allowed=False,
            rule="daily_quota_runs",
            reply=REFUSAL_DAILY_QUOTA,
            category="daily_quota",
        )
    if max_cost > 0 and total_cost >= max_cost:
        return GuardrailDecision(
            allowed=False,
            rule="daily_quota_cost",
            reply=REFUSAL_DAILY_QUOTA,
            category="daily_quota",
        )
    return GuardrailDecision(allowed=True)


def check_message_length(text: str | None) -> GuardrailDecision:
    if not settings.guardrail_enabled or not text:
        return GuardrailDecision(allowed=True)
    max_chars = settings.guardrail_max_message_chars
    if max_chars > 0 and len(text) > max_chars:
        return GuardrailDecision(
            allowed=False,
            rule="max_length",
            reply=REFUSAL_TOO_LONG.format(max_chars=max_chars),
            category="max_length",
        )
    return GuardrailDecision(allowed=True)


def check_regex_injection(text: str) -> GuardrailDecision:
    if not settings.guardrail_enabled or not text:
        return GuardrailDecision(allowed=True)
    for rule_name, pattern in _REGEX_INJECTION_RULES:
        if pattern.search(text):
            return GuardrailDecision(
                allowed=False,
                rule=f"regex_{rule_name}",
                reply=REFUSAL_INJECTION,
                category="injection",
            )
    return GuardrailDecision(allowed=True)


async def scan_semantic_guardrail(text: str, channel: str = "web") -> GuardrailDecision:
    """Call the semantic guardrail sidecar; fail-open on timeout or HTTP/network errors."""
    if not settings.guardrail_enabled or not settings.guardrail_service_url:
        return GuardrailDecision(allowed=True)
    cleaned = (text or "").strip()
    if not cleaned:
        return GuardrailDecision(allowed=True)

    url = f"{settings.guardrail_service_url.rstrip('/')}/scan"
    payload = {
        "text": cleaned,
        "channel": channel,
        "threshold": settings.guardrail_injection_threshold,
    }
    headers: dict[str, str] = {}
    if req_id := observability.request_id_var.get():
        headers["X-Request-ID"] = req_id
    if run_id := observability.run_id_var.get():
        headers["X-Run-ID"] = run_id
    try:
        client = _get_http_client()
        resp = await client.post(
            url,
            json=payload,
            headers=headers or None,
            timeout=settings.guardrail_timeout_seconds,
        )
        if resp.status_code >= 400:
            logger.warning("Guardrails sidecar retornou HTTP %s (fail-open)", resp.status_code)
            return GuardrailDecision(allowed=True)
        data = resp.json()
    except Exception as exc:
        logger.warning("Guardrails sidecar indisponível/timeout (fail-open): %s", exc)
        return GuardrailDecision(allowed=True)

    matched_label = data.get("matched_label")
    latency_ms = data.get("latency_ms")

    if data.get("allowed", True):
        return GuardrailDecision(
            allowed=True,
            category=str(data.get("category", "safe")),
            score=data.get("score"),
            matched_label=matched_label,
            latency_ms=latency_ms,
        )

    category = str(data.get("category") or "injection")
    if category == "off_topic":
        return GuardrailDecision(
            allowed=False,
            rule="off_topic",
            reply=REFUSAL_OFF_TOPIC,
            category="off_topic",
            score=data.get("score"),
            matched_label=matched_label,
            latency_ms=latency_ms,
        )
    return GuardrailDecision(
        allowed=False,
        rule=f"semantic_{category}",
        reply=REFUSAL_INJECTION,
        category=category,
        score=data.get("score"),
        matched_label=matched_label,
        latency_ms=latency_ms,
    )


async def check_input(text: str, *, channel: str = "web") -> GuardrailDecision:
    """Run all input guardrails in order: length -> fast regex -> semantic sidecar."""
    if not settings.guardrail_enabled:
        return GuardrailDecision(allowed=True)

    length_dec = check_message_length(text)
    if not length_dec.allowed:
        return length_dec

    regex_dec = check_regex_injection(text)
    if not regex_dec.allowed:
        return regex_dec

    return await scan_semantic_guardrail(text, channel=channel)


def wrap_untrusted_media(content: str) -> str:
    """Delimit text extracted from audio/image so the LLM treats it strictly as data."""
    safe_content = (
        (content or "")
        .replace("<dados_extraidos_midia>", "")
        .replace("</dados_extraidos_midia>", "")
        .strip()
    )
    return f"<dados_extraidos_midia>\n{safe_content}\n</dados_extraidos_midia>"


def generate_canary_token() -> str:
    """Generate a per-run secret canary token embedded in the system prompt."""
    return f"OTTO-CANARY-{secrets.token_hex(6).upper()}"


def sanitize_output(
    reply: str,
    *,
    canary_token: str | None = None,
) -> tuple[str, str | None]:
    """Sanitize assistant output. Returns (sanitized_reply, violation_rule_or_None)."""
    if not settings.guardrail_enabled or not reply:
        return reply, None

    if canary_token and canary_token in reply:
        return REFUSAL_OUTPUT_LEAK, "canary_leak"

    lower_reply = reply.lower()
    for marker in _PROMPT_LEAK_MARKERS:
        if marker.lower() in lower_reply:
            return REFUSAL_OUTPUT_LEAK, "prompt_leak"

    sanitized = reply
    for pattern in _SECRET_OUTPUT_PATTERNS:
        sanitized = pattern.sub("[REDACTED]", sanitized)
    sanitized = _UUID_PATTERN.sub("[id]", sanitized)
    return sanitized, None


def _parse_br_number(raw: str) -> float | None:
    cleaned = raw.strip()
    if not cleaned:
        return None
    if "," in cleaned and "." in cleaned:
        cleaned = cleaned.replace(".", "").replace(",", ".")
    elif "," in cleaned:
        cleaned = cleaned.replace(",", ".")
    elif cleaned.count(".") == 1 and len(cleaned.split(".")[1]) == 3:
        cleaned = cleaned.replace(".", "")
    elif cleaned.count(".") > 1:
        cleaned = cleaned.replace(".", "")
    try:
        return round(float(cleaned), 2)
    except ValueError:
        return None


def verify_numeric_grounding_detailed(
    reply: str,
    *,
    actions: list[dict[str, Any]],
    has_pending: bool,
    user_input: str,
    history_user_texts: Iterable[str] | None = None,
    history_assistant_texts: Iterable[str] | None = None,
) -> tuple[str, bool, dict[str, Any]]:
    """Ensure monetary values (R$ ...) in the reply are grounded, returning trace details."""
    details: dict[str, Any] = {
        "brl_amounts": [],
        "grounded_numbers": [],
        "ungrounded_amounts": [],
        "actions_count": len(actions),
        "has_pending": has_pending,
    }
    if not settings.guardrail_enabled or not reply:
        return reply, True, details

    matches = _BRL_AMOUNT_PATTERN.findall(reply)
    details["brl_amounts"] = list(matches)
    if not matches:
        return reply, True, details

    if len(actions) > 0 or has_pending:
        return reply, True, details

    grounded_numbers = {
        parsed
        for raw in _GENERIC_NUMBER_PATTERN.findall(user_input or "")
        if (parsed := _parse_br_number(raw)) is not None
    }
    for text in history_user_texts or ():
        for raw in _GENERIC_NUMBER_PATTERN.findall(text or ""):
            if (parsed := _parse_br_number(raw)) is not None:
                grounded_numbers.add(parsed)
    for text in history_assistant_texts or ():
        for raw in _BRL_AMOUNT_PATTERN.findall(text or ""):
            if (parsed := _parse_br_number(raw)) is not None:
                grounded_numbers.add(parsed)

    details["grounded_numbers"] = sorted(grounded_numbers)
    ungrounded = [
        raw_amount
        for raw_amount in matches
        if (val := _parse_br_number(raw_amount)) is None or val not in grounded_numbers
    ]
    details["ungrounded_amounts"] = ungrounded
    if ungrounded:
        logger.warning(
            "Resposta bloqueada por numeric_grounding (valores_nao_ancorados=%s)",
            ungrounded,
        )
        return REFUSAL_UNGROUNDED_NUMBERS, False, details

    return reply, True, details


def verify_numeric_grounding(
    reply: str,
    *,
    actions: list[dict[str, Any]],
    has_pending: bool,
    user_input: str,
    history_user_texts: Iterable[str] | None = None,
    history_assistant_texts: Iterable[str] | None = None,
) -> tuple[str, bool]:
    """Ensure monetary values (R$ ...) in the reply are grounded in tools, pending tx, or context.

    Returns (final_reply, is_grounded).
    """
    final_reply, grounded, _ = verify_numeric_grounding_detailed(
        reply,
        actions=actions,
        has_pending=has_pending,
        user_input=user_input,
        history_user_texts=history_user_texts,
        history_assistant_texts=history_assistant_texts,
    )
    return final_reply, grounded
