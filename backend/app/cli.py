import argparse
import asyncio
import json
import sys
from typing import Any

import httpx

from app import db, sync_service
from app.config import local_today
from app.pluggy_client import PluggyNotConfiguredError, pluggy_client


def _print_json(data: Any) -> None:
    print(json.dumps(data, indent=2, default=str, ensure_ascii=False))


async def _run_command(args: argparse.Namespace) -> int:
    await db.pool.open(wait=True)
    await db.init_pluggy_schema()
    try:
        if args.command in {"register", "sync"} and args.user_id:
            user = await db.get_user(args.user_id)
            if not user:
                print(f"User not found: {args.user_id}", file=sys.stderr)
                return 4

        if args.command == "register":
            result = await sync_service.sync_full_item(
                args.item_id, user_id=args.user_id
            )
            _print_json(result)
            return 0

        if args.command == "sync":
            result = await sync_service.sync_full_item(
                args.item_id, date_from=args.date_from, user_id=args.user_id
            )
            _print_json(result)
            return 0

        if args.command == "refresh":
            result = await sync_service.refresh_item(
                args.item_id,
                wait=not args.no_wait,
                timeout_seconds=args.timeout,
            )
            _print_json(result)
            return 0

        if args.command == "status":
            items = await db.list_items(user_id=args.user_id)
            _print_json({"results": items})
            return 0

        if args.command == "metrics":
            from datetime import date, timedelta

            from app import metrics_service

            since = local_today() - timedelta(days=args.days)
            _print_json(
                {
                    "since": since,
                    "summary": await metrics_service.get_summary(None, since, None),
                    "by_model": await metrics_service.get_by_model(None, since, None),
                    "tools": await metrics_service.get_tools_usage(None, since, None),
                }
            )
            return 0

        if args.command == "metrics-prune":
            from app import metrics_service

            deleted = await metrics_service.prune_calls(args.older_than_days)
            print(f"llm_calls removidas: {deleted}")
            return 0

        if args.command == "traces":
            from app import metrics_service

            runs = await metrics_service.list_runs(
                args.user_id,
                status=args.status,
                channel=args.channel,
                limit=args.last,
            )
            if args.json:
                _print_json({"results": runs})
                return 0
            if not runs:
                print("Nenhuma execução encontrada.")
                return 0
            for r in runs:
                tools = ",".join(r.get("tools_used") or []) or "-"
                err = f" | err={r.get('error_type')}: {r.get('error_message')}" if r.get("error_type") else ""
                print(
                    f"{r['started_at']} | {r['id']} | ch={r['channel']} | "
                    f"status={r['status']} | {r['latency_ms']}ms | tools={tools}{err}"
                )
            return 0

        if args.command == "trace":
            from app import metrics_service

            detail = await metrics_service.get_run_detail(args.run_id)
            if not detail:
                print(f"Execução não encontrada: {args.run_id}", file=sys.stderr)
                return 4
            if args.json:
                _print_json(detail)
                return 0
            run = detail["run"]
            print(
                f"Run {run['id']} | user={run.get('user_id')} | session={run.get('session_id')} | "
                f"channel={run['channel']} | status={run['status']} | latency={run['latency_ms']}ms"
            )
            if run.get("error_type"):
                print(f"Error: {run['error_type']} - {run.get('error_message')}")
            print("\n--- Timeline ---")
            for ev in detail["events"]:
                dur = f" ({ev['duration_ms']}ms)" if ev.get("duration_ms") is not None else ""
                payload_str = (
                    json.dumps(ev["payload"], default=str, ensure_ascii=False)
                    if ev.get("payload") is not None
                    else ""
                )
                print(
                    f"[{ev['seq']:02d}] {ev['stage']} ({ev['component']}, {ev['status']}){dur} {payload_str}"
                )
            return 0

        if args.command == "prune-traces":
            from app import metrics_service

            res = await metrics_service.prune_traces(args.days)
            print(
                f"Runs removidos: {res['runs_deleted']} | llm_calls removidas: {res['calls_deleted']}"
            )
            return 0

        if args.command == "chat":
            return await _chat(args)

        if args.command == "auth-token":
            from app import auth_service

            if args.user_id:
                user = await db.get_user(args.user_id)
                if not user:
                    print(f"User not found: {args.user_id}", file=sys.stderr)
                    return 4
            else:
                if args.email:
                    # Create a user with the supplied name and email
                    user = await db.create_user(name=args.name or None, email=args.email)
                    # Link the newly created user to the generic CLI identity
                    await db.link_user_identity(
                        user_id=user["id"],
                        channel="cli",
                        external_id="dev",
                        username=args.name,
                        metadata=None,
                    )
                else:
                    user = await db.get_or_create_user_by_identity(
                        channel="cli",
                        external_id="dev",
                        name=args.name or "Dev CLI",
                    )
            raw_token, expires_at = await auth_service.create_exchange_token(user["id"])
            _print_json(
                {
                    "user_id": user["id"],
                    "token": raw_token,
                    "expires_at": expires_at,
                }
            )
            return 0

        return 1
    except PluggyNotConfiguredError as exc:
        print(f"Configuration error: {exc}", file=sys.stderr)
        return 2
    except httpx.HTTPStatusError as exc:
        print(
            f"Pluggy API error ({exc.response.status_code}): {exc.response.text}",
            file=sys.stderr,
        )
        return 3
    finally:
        await pluggy_client.close()
        await db.pool.close()


async def _chat(args: argparse.Namespace) -> int:
    """Talk to the agent from the terminal (dev/test helper, no HTTP channel needed)."""
    import mimetypes
    from pathlib import Path

    from app import agent_service, llm_registry

    user = (
        await db.get_user(args.user_id)
        if args.user_id
        else await db.get_or_create_user_by_identity(
            channel="cli", external_id="dev", name="Dev CLI"
        )
    )
    if not user:
        print(f"User not found: {args.user_id}", file=sys.stderr)
        return 4
    print(f"user_id: {user['id']}", file=sys.stderr)

    async def send(text: str | None, media: Any = None) -> None:
        try:
            resp = await agent_service.handle_message(
                user_id=user["id"], channel="cli", message=text, media=media
            )
        except llm_registry.LLMNotConfiguredError as exc:
            print(
                f"Erro: {exc} Cadastre um provedor LLM em Configurações para o usuário {user['id']} ou informe --user-id.",
                file=sys.stderr,
            )
            return
        if resp.transcript:
            print(f"[transcrição] {resp.transcript}")
        print(f"Otto: {resp.reply}")
        if resp.actions:
            print(f"  (tools: {[a['tool'] for a in resp.actions]})")
        if resp.transaction:
            print(f"  (transação: {json.dumps(resp.transaction, default=str, ensure_ascii=False)})")

    media = None
    for kind, path in (("audio", args.audio), ("image", args.image)):
        if path:
            p = Path(path)
            mime = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
            media = agent_service.Media(kind, p.read_bytes(), mime, p.name)

    if args.message or media:
        await send(args.message, media)
        return 0

    print("Modo interativo (Ctrl+D ou 'sair' para encerrar)")
    while True:
        try:
            text = await asyncio.to_thread(input, "Você: ")
        except EOFError:
            return 0
        if text.strip().lower() in {"sair", "exit", "quit"}:
            return 0
        if text.strip():
            await send(text)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m app.cli",
        description="CLI for managing and syncing Pluggy Open Finance items.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_register = sub.add_parser(
        "register", help="Register an existing Pluggy itemId and run initial sync."
    )
    p_register.add_argument("item_id", help="Pluggy item ID from the Pluggy Dashboard")
    p_register.add_argument(
        "--user-id",
        dest="user_id",
        default=None,
        help="Optional user UUID to link this Pluggy item to",
    )

    p_sync = sub.add_parser(
        "sync", help="Pull latest accounts and transactions from Pluggy into Postgres."
    )
    p_sync.add_argument("item_id", help="Pluggy item ID")
    p_sync.add_argument(
        "--from",
        dest="date_from",
        default=None,
        help="Optional start date (YYYY-MM-DD)",
    )
    p_sync.add_argument(
        "--user-id",
        dest="user_id",
        default=None,
        help="Optional user UUID to link this Pluggy item to",
    )

    p_refresh = sub.add_parser(
        "refresh",
        help="Trigger Pluggy to re-fetch from the bank (PATCH /items/{id}).",
    )
    p_refresh.add_argument("item_id", help="Pluggy item ID")
    p_refresh.add_argument(
        "--no-wait",
        action="store_true",
        help="Return immediately instead of polling until UPDATED and syncing DB.",
    )
    p_refresh.add_argument(
        "--timeout",
        type=int,
        default=60,
        help="Max seconds to wait for UPDATED when polling (default: 60).",
    )

    p_status = sub.add_parser("status", help="List all registered items and their sync status.")
    p_status.add_argument(
        "--user-id",
        dest="user_id",
        default=None,
        help="Optional user UUID to filter items",
    )

    p_metrics = sub.add_parser("metrics", help="Show LLM usage indicators.")
    p_metrics.add_argument("--days", type=int, default=7, help="Window in days (default: 7)")

    p_prune = sub.add_parser("metrics-prune", help="Delete old detailed llm_calls rows.")
    p_prune.add_argument("--older-than-days", type=int, default=180, dest="older_than_days")

    p_traces = sub.add_parser("traces", help="List recent agent runs.")
    p_traces.add_argument("--last", type=int, default=10, help="Number of runs to show (default: 10)")
    p_traces.add_argument("--status", default=None, help="Filter by status (e.g. blocked_guardrail)")
    p_traces.add_argument("--channel", default=None, help="Filter by channel (e.g. web, telegram)")
    p_traces.add_argument("--user-id", dest="user_id", default=None, help="Filter by user UUID")
    p_traces.add_argument("--json", action="store_true", help="Output raw JSON")

    p_trace = sub.add_parser("trace", help="Show step-by-step timeline for a run_id.")
    p_trace.add_argument("run_id", help="Agent run UUID")
    p_trace.add_argument("--json", action="store_true", help="Output raw JSON")

    p_prune_traces = sub.add_parser("prune-traces", help="Delete old agent_runs and agent_run_events.")
    p_prune_traces.add_argument("--days", type=int, default=30, help="Retention window in days (default: 30)")

    p_chat = sub.add_parser("chat", help="Talk to the Otto agent (interactive or one-shot).")
    p_chat.add_argument("message", nargs="?", default=None, help="One-shot text message")
    p_chat.add_argument("--audio", default=None, help="Path to an audio file")
    p_chat.add_argument("--image", default=None, help="Path to a receipt image")
    p_chat.add_argument("--user-id", dest="user_id", default=None, help="Existing user UUID")

    p_auth = sub.add_parser(
        "auth-token", help="Generate a one-time temporary login token for the web UI."
    )
    p_auth.add_argument("--user-id", dest="user_id", default=None, help="Existing user UUID")
    p_auth.add_argument("--name", default=None, help="Display name when creating dev user")
    p_auth.add_argument("--email", default=None, help="Email when creating dev user")
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    raise SystemExit(asyncio.run(_run_command(args)))


if __name__ == "__main__":
    main()
