"""SMTP email delivery service for 2FA verification codes."""

import asyncio
import logging
import smtplib
from email.message import EmailMessage

from app.config import settings

logger = logging.getLogger("emcache.email")


class EmailNotConfiguredError(RuntimeError):
    """Raised when SMTP settings are incomplete."""


class EmailDeliveryError(RuntimeError):
    """Raised when sending an email via SMTP fails."""


def _ensure_smtp_configured() -> tuple[str, int, str]:
    host = (settings.smtp_host or "").strip()
    sender = (settings.smtp_from or settings.smtp_user or "").strip()
    if not host or not sender:
        raise EmailNotConfiguredError(
            "Serviço de e-mail SMTP não configurado (defina SMTP_HOST e SMTP_FROM)."
        )
    return host, int(settings.smtp_port or 587), sender


def _send_sync(message: EmailMessage, host: str, port: int) -> None:
    user = (settings.smtp_user or "").strip()
    password = settings.smtp_password or ""
    timeout = 15

    if settings.smtp_use_ssl:
        with smtplib.SMTP_SSL(host, port, timeout=timeout) as client:
            if user and password:
                client.login(user, password)
            client.send_message(message)
        return

    with smtplib.SMTP(host, port, timeout=timeout) as client:
        client.ehlo()
        if settings.smtp_use_tls:
            client.starttls()
            client.ehlo()
        if user and password:
            client.login(user, password)
        client.send_message(message)


async def send_verification_code_email(
    *,
    to_email: str,
    code: str,
    purpose: str,
    ttl_minutes: int,
) -> None:
    """Send a 6-digit verification code email asynchronously via SMTP."""
    host, port, sender = _ensure_smtp_configured()
    if purpose == "register":
        action_label = "criação da sua conta"
    elif purpose == "reset_password":
        action_label = "redefinição da sua senha"
    else:
        action_label = "acesso à sua conta"

    msg = EmailMessage()
    msg["Subject"] = f"Seu código de verificação emcache: {code}"
    msg["From"] = sender
    msg["To"] = to_email

    msg.set_content(
        f"Olá!\n\n"
        f"Use o código abaixo para confirmar a {action_label} no emcache:\n\n"
        f"    {code}\n\n"
        f"Este código é válido por {ttl_minutes} minutos e pode ser usado apenas uma vez.\n"
        f"Se você não solicitou este código, ignore este e-mail e altere sua senha.\n"
    )

    msg.add_alternative(
        f"""\
<!doctype html>
<html lang="pt-BR">
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background:#0f172a; color:#e2e8f0; padding:24px;">
    <div style="max-width:480px; margin:0 auto; background:#1e293b; border:1px solid #334155; border-radius:16px; padding:28px;">
      <h2 style="margin:0 0 12px; color:#ffffff; font-size:20px;">emcache — Código de verificação</h2>
      <p style="margin:0 0 20px; font-size:14px; line-height:1.5; color:#cbd5e1;">
        Use o código abaixo para confirmar a <strong>{action_label}</strong>:
      </p>
      <div style="text-align:center; background:#0f172a; border:1px solid #10b981; border-radius:12px; padding:16px; margin:0 0 20px;">
        <span style="font-size:32px; font-weight:700; letter-spacing:8px; color:#34d399; font-family:monospace;">{code}</span>
      </div>
      <p style="margin:0 0 8px; font-size:13px; color:#94a3b8;">
        Válido por <strong>{ttl_minutes} minutos</strong> (uso único).
      </p>
      <p style="margin:0; font-size:12px; color:#64748b;">
        Se você não solicitou este acesso, ignore este e-mail e considere alterar sua senha.
      </p>
    </div>
  </body>
</html>
""",
        subtype="html",
    )

    try:
        await asyncio.to_thread(_send_sync, msg, host, port)
    except Exception as exc:
        logger.error("Falha ao enviar e-mail SMTP para %s: %s", to_email, exc)
        raise EmailDeliveryError("Não foi possível enviar o código de verificação por e-mail.") from exc
