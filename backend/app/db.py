from decimal import Decimal, ROUND_HALF_UP
from typing import Any
from uuid import UUID

from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from app.config import settings
from app.institution_resolver import (
    ResolvedInstitution,
    is_aggregator_connector,
    resolve_by_alias,
    resolve_institution_from_accounts,
    slugify_institution,
)
from app.sql_loader import load_sql

pool = AsyncConnectionPool(
    conninfo=settings.database_url,
    open=False,
    kwargs={"row_factory": dict_row},
)


def to_cents(value: float | int | str | None) -> int | None:
    """Convert a monetary amount to integer cents without float drift."""
    if value is None:
        return None
    dec = Decimal(str(value))
    return int((dec * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _slugify(value: str) -> str:
    """Normalize an institution name into an ASCII URL-safe slug."""
    return slugify_institution(value)


async def _upsert_resolved_institution(
    conn: Any,
    resolved: ResolvedInstitution,
) -> UUID | None:
    """Find or create a canonical institution row from a ResolvedInstitution."""
    if resolved.bank_code:
        cur = await conn.execute(
            load_sql("institutions/find_by_bank_code.sql"),
            (resolved.bank_code,),
        )
        by_code = await cur.fetchone()
        if by_code:
            return by_code["id"]

    cur = await conn.execute(load_sql("institutions/find_by_slug.sql"), (resolved.slug,))
    by_slug = await cur.fetchone()
    if by_slug:
        if resolved.bank_code:
            await conn.execute(
                load_sql("institutions/set_bank_code.sql"),
                (resolved.bank_code, by_slug["id"]),
            )
        return by_slug["id"]

    if resolved.bank_code:
        cur = await conn.execute(
            load_sql("institutions/upsert_by_bank_code.sql"),
            (resolved.name, resolved.slug, resolved.bank_code),
        )
        inserted = await cur.fetchone()
        return inserted["id"] if inserted else None

    cur = await conn.execute(
        load_sql("institutions/upsert_by_slug.sql"),
        (resolved.name, resolved.slug),
    )
    inserted = await cur.fetchone()
    return inserted["id"] if inserted else None


async def _upsert_institution_from_connector(
    conn: Any,
    connector_id: int | None,
    connector_name: str | None,
) -> UUID | None:
    """Resolve or create an institution row for a non-aggregator Pluggy connector."""
    if is_aggregator_connector(connector_id, connector_name):
        return None
    if connector_id is None and not connector_name:
        return None

    alias_match = resolve_by_alias(connector_name)
    name = alias_match.name if alias_match else (connector_name or f"Connector {connector_id}").strip()
    base_slug = alias_match.slug if alias_match else _slugify(name)
    bank_code = alias_match.bank_code if alias_match else None

    if connector_id is not None:
        cur = await conn.execute(
            load_sql("institutions/find_by_connector_id.sql"),
            (connector_id,),
        )
        row = await cur.fetchone()
        if row:
            await conn.execute(
                load_sql("institutions/update_name.sql"),
                (name, row["id"], name),
            )
            if bank_code:
                await conn.execute(
                    load_sql("institutions/set_bank_code.sql"),
                    (bank_code, row["id"]),
                )
            return row["id"]

        if bank_code:
            cur = await conn.execute(
                load_sql("institutions/find_by_bank_code.sql"),
                (bank_code,),
            )
            existing_code = await cur.fetchone()
            if existing_code and existing_code["pluggy_connector_id"] is None:
                await conn.execute(
                    load_sql("institutions/attach_connector_by_id.sql"),
                    (connector_id, existing_code["name"], existing_code["id"]),
                )
                return existing_code["id"]

        slug = base_slug
        cur = await conn.execute(load_sql("institutions/find_by_slug.sql"), (slug,))
        existing_slug = await cur.fetchone()
        if existing_slug:
            if existing_slug["pluggy_connector_id"] is None:
                await conn.execute(
                    load_sql("institutions/attach_connector_by_id.sql"),
                    (connector_id, name, existing_slug["id"]),
                )
                if bank_code:
                    await conn.execute(
                        load_sql("institutions/set_bank_code.sql"),
                        (bank_code, existing_slug["id"]),
                    )
                return existing_slug["id"]
            slug = f"{base_slug}-{connector_id}"

        cur = await conn.execute(
            load_sql("institutions/upsert_by_connector.sql"),
            (name, slug, connector_id),
        )
        inserted = await cur.fetchone()
        if inserted and bank_code:
            await conn.execute(
                load_sql("institutions/set_bank_code.sql"),
                (bank_code, inserted["id"]),
            )
        return inserted["id"] if inserted else None

    return await _upsert_resolved_institution(
        conn,
        ResolvedInstitution(name=name, slug=base_slug, bank_code=bank_code),
    )


async def resolve_and_update_item_institution(
    item_id: str,
    accounts: list[dict[str, Any]] | None = None,
) -> UUID | None:
    """Resolve and persist the real bank institution for an aggregator Pluggy item."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("pluggy/get_item_by_pluggy_id.sql"),
            (item_id,),
        )
        item = await cur.fetchone()
        if not item:
            return None
        if item.get("institution_override"):
            return item.get("institution_id")
        if not is_aggregator_connector(item.get("connector_id"), item.get("connector_name")):
            return item.get("institution_id")

        account_rows = accounts
        if account_rows is None:
            cur_acc = await conn.execute(
                load_sql("pluggy/list_accounts_raw_by_item.sql"),
                (item_id,),
            )
            account_rows = await cur_acc.fetchall()

        resolved = resolve_institution_from_accounts(account_rows)
        if not resolved:
            return item.get("institution_id")

        inst_id = await _upsert_resolved_institution(conn, resolved)
        if inst_id:
            await conn.execute(
                load_sql("pluggy/update_item_institution.sql"),
                (inst_id, item_id),
            )
        return inst_id


async def set_item_institution(
    pluggy_item_id: str,
    *,
    institution_id: UUID | str | None = None,
    institution_name: str | None = None,
    manual_override: bool = True,
) -> dict[str, Any] | None:
    """Explicitly assign an institution to a Pluggy item (by ID or name)."""
    async with pool.connection() as conn:
        target_id: UUID | None = None
        if institution_id is not None:
            cur = await conn.execute(
                load_sql("institutions/get_by_id.sql"),
                {"id": str(institution_id)},
            )
            inst = await cur.fetchone()
            if not inst:
                raise ValueError(f"Instituição não encontrada: {institution_id}")
            target_id = inst["id"]
        elif institution_name and institution_name.strip():
            cleaned = institution_name.strip()
            alias = resolve_by_alias(cleaned)
            resolved = alias or ResolvedInstitution(
                name=cleaned,
                slug=_slugify(cleaned),
                bank_code=None,
            )
            target_id = await _upsert_resolved_institution(conn, resolved)
        else:
            raise ValueError("Informe institution_id ou institution_name")

        cur_upd = await conn.execute(
            load_sql("pluggy/set_item_institution_override.sql"),
            {
                "pluggy_item_id": pluggy_item_id,
                "institution_id": target_id,
                "institution_override": manual_override,
            },
        )
        return await cur_upd.fetchone()


async def init_pluggy_schema() -> None:
    """Ensure all tables, migrations, and unified views exist idempotently."""
    async with pool.connection() as conn:
        await conn.execute(load_sql("schema/init.sql"))

        cur = await conn.execute(load_sql("pluggy/list_items_pending_institution.sql"))
        pending_items = await cur.fetchall()
        for row in pending_items:
            inst_id = await _upsert_institution_from_connector(
                conn, row["connector_id"], row["connector_name"]
            )
            if inst_id:
                await conn.execute(
                    load_sql("pluggy/update_item_institution.sql"),
                    (inst_id, row["pluggy_item_id"]),
                )

        # Backfill aggregator items (e.g. MeuPluggy) using persisted account payloads.
        cur_agg = await conn.execute(load_sql("pluggy/list_aggregator_items.sql"))
        agg_items = await cur_agg.fetchall()
        for row in agg_items:
            if row.get("institution_override"):
                continue
            cur_acc = await conn.execute(
                load_sql("pluggy/list_accounts_raw_by_item.sql"),
                (row["pluggy_item_id"],),
            )
            account_rows = await cur_acc.fetchall()
            resolved = resolve_institution_from_accounts(account_rows)
            if resolved:
                inst_id = await _upsert_resolved_institution(conn, resolved)
                if inst_id:
                    await conn.execute(
                        load_sql("pluggy/update_item_institution.sql"),
                        (inst_id, row["pluggy_item_id"]),
                    )

        await conn.execute(load_sql("schema/backfill_manual_institutions.sql"))
        await conn.execute(load_sql("schema/backfill_pluggy_users.sql"))
        await conn.execute(load_sql("institutions/delete_unused_by_slug.sql"), ("meupluggy",))
        await conn.execute(load_sql("institutions/delete_unused_by_slug.sql"), ("meu-pluggy",))


async def _resolve_user_id_from_client_user_id(
    conn: Any, client_user_id: str | None
) -> UUID | None:
    if not client_user_id:
        return None
    cur = await conn.execute(
        load_sql("users/resolve_by_client_user_id.sql"),
        (client_user_id,),
    )
    row = await cur.fetchone()
    return row["id"] if row else None


async def upsert_item(
    item: dict[str, Any],
    user_id: UUID | str | None = None,
) -> None:
    connector = item.get("connector") or {}
    connector_id = connector.get("id")
    connector_name = connector.get("name")
    client_user_id = item.get("clientUserId")

    async with pool.connection() as conn:
        resolved_user_id = user_id or await _resolve_user_id_from_client_user_id(
            conn, client_user_id
        )
        institution_id = await _upsert_institution_from_connector(
            conn, connector_id, connector_name
        )
        params = {
            "pluggy_item_id": item["id"],
            "user_id": str(resolved_user_id) if resolved_user_id else None,
            "institution_id": institution_id,
            "connector_id": connector_id,
            "connector_name": connector_name,
            "status": item.get("status", "UPDATING"),
            "execution_status": item.get("executionStatus"),
            "client_user_id": client_user_id,
            "last_updated_at": item.get("lastUpdatedAt"),
            "next_auto_sync_at": item.get("nextAutoSyncAt"),
            "raw_payload": Jsonb(item),
        }
        await conn.execute(load_sql("pluggy/upsert_item.sql"), params)


async def upsert_accounts(item_id: str, accounts: list[dict[str, Any]]) -> None:
    if not accounts:
        return

    rows = []
    for acc in accounts:
        credit_data = acc.get("creditData") or {}
        rows.append(
            {
                "pluggy_account_id": acc["id"],
                "pluggy_item_id": item_id,
                "type": acc.get("type", "BANK"),
                "subtype": acc.get("subtype"),
                "name": acc.get("name"),
                "number": acc.get("number"),
                "balance_cents": to_cents(acc.get("balance", 0)) or 0,
                "currency_code": acc.get("currencyCode", "BRL"),
                "credit_limit_cents": to_cents(credit_data.get("creditLimit")),
                "available_credit_limit_cents": to_cents(
                    credit_data.get("availableCreditLimit")
                ),
                "raw_payload": Jsonb(acc),
            }
        )

    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.executemany(load_sql("pluggy/upsert_accounts.sql"), rows)


async def upsert_transactions(
    item_id: str, account_id: str, transactions: list[dict[str, Any]]
) -> int:
    if not transactions:
        return 0

    rows = []
    for tx in transactions:
        payment_data = tx.get("paymentData") or {}
        merchant = tx.get("merchant") or {}
        rows.append(
            {
                "pluggy_transaction_id": tx["id"],
                "pluggy_account_id": tx.get("accountId") or account_id,
                "pluggy_item_id": item_id,
                "description": tx.get("description") or "",
                "description_raw": tx.get("descriptionRaw"),
                "amount_cents": to_cents(tx.get("amount", 0)) or 0,
                "currency_code": tx.get("currencyCode", "BRL"),
                "date": tx["date"],
                "type": tx.get("type", "DEBIT"),
                "status": tx.get("status"),
                "category": tx.get("category"),
                "category_id": tx.get("categoryId"),
                "payment_method": payment_data.get("paymentMethod"),
                "merchant_name": merchant.get("name"),
                "raw_payload": Jsonb(tx),
            }
        )

    async with pool.connection() as conn:
        async with conn.cursor() as cur:
            await cur.executemany(load_sql("pluggy/upsert_transactions.sql"), rows)

    return len(rows)


async def delete_transactions_by_ids(transaction_ids: list[str]) -> int:
    if not transaction_ids:
        return 0
    async with pool.connection() as conn:
        res = await conn.execute(
            load_sql("pluggy/delete_transactions_by_ids.sql"),
            (transaction_ids,),
        )
        return res.rowcount or 0


async def delete_item_cascade(item_id: str) -> None:
    async with pool.connection() as conn:
        await conn.execute(load_sql("pluggy/delete_item_cascade.sql"), (item_id,))


async def get_account_item_map(account_ids: list[str]) -> dict[str, str]:
    if not account_ids:
        return {}
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("pluggy/get_account_item_map.sql"),
            (account_ids,),
        )
        rows = await cur.fetchall()
        return {r["pluggy_account_id"]: r["pluggy_item_id"] for r in rows}


async def list_institutions() -> list[dict[str, Any]]:
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("institutions/list.sql"))
        return await cur.fetchall()


async def list_items(user_id: UUID | str | None = None) -> list[dict[str, Any]]:
    params = {"user_id": str(user_id) if user_id else None}
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("pluggy/list_items.sql"), params)
        return await cur.fetchall()


async def get_item_by_pluggy_id(pluggy_item_id: str) -> dict[str, Any] | None:
    """Fetch a Pluggy item by its external pluggy_item_id."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("pluggy/get_item_by_pluggy_id.sql"),
            (pluggy_item_id,),
        )
        return await cur.fetchone()


async def list_accounts(
    item_id: str | None = None,
    user_id: UUID | str | None = None,
) -> list[dict[str, Any]]:
    params = {
        "item_id": item_id,
        "user_id": str(user_id) if user_id else None,
    }
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("pluggy/list_accounts.sql"), params)
        return await cur.fetchall()


async def list_transactions(
    *,
    account_id: str | None = None,
    item_id: str | None = None,
    user_id: UUID | str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[dict[str, Any]]:
    params = {
        "account_id": account_id,
        "item_id": item_id,
        "user_id": str(user_id) if user_id else None,
        "limit": limit,
        "offset": offset,
    }
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("pluggy/list_transactions.sql"), params)
        return await cur.fetchall()


async def list_unified_transactions(
    *,
    user_id: UUID | str | None = None,
    institution_id: UUID | str | None = None,
    source: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[dict[str, Any]]:
    params = {
        "user_id": str(user_id) if user_id else None,
        "institution_id": str(institution_id) if institution_id else None,
        "source": source,
        "limit": limit,
        "offset": offset,
    }
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("transactions/list_unified.sql"), params)
        return await cur.fetchall()


async def create_user(
    *,
    name: str | None = None,
    email: str | None = None,
) -> dict[str, Any]:
    """Create a new user row and return it."""
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("users/create.sql"), (name, email))
        row = await cur.fetchone()
        assert row is not None
        return row


async def get_user(user_id: UUID | str) -> dict[str, Any] | None:
    """Fetch a user by UUID."""
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("users/get_by_id.sql"), (str(user_id),))
        return await cur.fetchone()


async def get_user_by_email(email: str) -> dict[str, Any] | None:
    """Fetch a user (including password_hash) by normalized email."""
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("users/get_by_email.sql"), (email.strip(),))
        return await cur.fetchone()


async def get_user_credentials(user_id: UUID | str) -> dict[str, Any] | None:
    """Fetch a user's credential fields by UUID."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("users/get_credentials_by_id.sql"),
            (str(user_id),),
        )
        return await cur.fetchone()


async def create_user_with_password(
    *,
    name: str,
    email: str,
    password_hash: str,
) -> dict[str, Any]:
    """Create a new user with email and password hash."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("users/create_with_password.sql"),
            (name.strip(), email.strip(), password_hash),
        )
        row = await cur.fetchone()
        assert row is not None
        return row


async def update_user_credentials(
    *,
    user_id: UUID | str,
    name: str | None,
    password_hash: str,
) -> dict[str, Any] | None:
    """Update a user's display name and password hash."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("users/update_credentials.sql"),
            (name.strip() if name else None, password_hash, str(user_id)),
        )
        return await cur.fetchone()


async def mark_user_email_verified(user_id: UUID | str) -> dict[str, Any] | None:
    """Mark a user's email as verified if not already marked."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("users/mark_email_verified.sql"),
            (str(user_id),),
        )
        return await cur.fetchone()


async def get_user_by_identity(channel: str, external_id: str) -> dict[str, Any] | None:
    """Resolve a user from a channel identity (e.g., telegram + chat_id)."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("users/get_by_identity.sql"),
            (channel, external_id),
        )
        return await cur.fetchone()


async def link_user_identity(
    *,
    user_id: UUID | str,
    channel: str,
    external_id: str,
    username: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Bind a channel identity (e.g. telegram_chat_id) to an existing user."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("users/link_identity.sql"),
            (
                str(user_id),
                channel,
                external_id,
                username,
                Jsonb(metadata) if metadata is not None else None,
            ),
        )
        row = await cur.fetchone()
        assert row is not None
        return row


async def get_or_create_user_by_identity(
    *,
    channel: str,
    external_id: str,
    name: str | None = None,
    username: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Return the user for a channel identity, creating both user and identity if needed."""
    existing = await get_user_by_identity(channel, external_id)
    if existing:
        return existing

    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("users/create.sql"), (name, None))
        user = await cur.fetchone()
        assert user is not None
        await conn.execute(
            load_sql("users/insert_identity_if_absent.sql"),
            (
                str(user["id"]),
                channel,
                external_id,
                username,
                Jsonb(metadata) if metadata is not None else None,
            ),
        )
        cur = await conn.execute(
            load_sql("users/get_by_identity.sql"),
            (channel, external_id),
        )
        row = await cur.fetchone()
        assert row is not None
        return row


async def get_or_create_chat_session(
    *,
    user_id: UUID | str,
    channel: str,
    external_session_id: str | None = None,
) -> dict[str, Any]:
    """Fetch or create a persistent chat session for a user and channel."""
    async with pool.connection() as conn:
        if external_session_id is not None:
            cur = await conn.execute(
                load_sql("chat/upsert_session_with_external.sql"),
                (str(user_id), channel, external_session_id),
            )
        else:
            cur = await conn.execute(
                load_sql("chat/upsert_session_default.sql"),
                (str(user_id), channel),
            )
        row = await cur.fetchone()
        assert row is not None
        return row


async def set_session_pending_transaction(
    session_id: UUID | str,
    pending_transaction_id: UUID | str | None,
) -> None:
    """Attach or clear the active pending manual transaction on a chat session."""
    async with pool.connection() as conn:
        await conn.execute(
            load_sql("chat/set_session_pending_transaction.sql"),
            (
                str(pending_transaction_id) if pending_transaction_id else None,
                str(session_id),
            ),
        )


async def append_chat_message(
    *,
    session_id: UUID | str,
    user_id: UUID | str,
    role: str,
    content: str,
    channel: str,
    input_type: str = "text",
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Persist a chat message and touch the parent session's last_message_at."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("chat/append_message.sql"),
            (
                str(session_id),
                str(user_id),
                role,
                content,
                channel,
                input_type,
                Jsonb(metadata) if metadata is not None else None,
            ),
        )
        msg = await cur.fetchone()
        await conn.execute(
            load_sql("chat/touch_session_last_message.sql"),
            (str(session_id),),
        )
        assert msg is not None
        return msg


async def list_chat_messages(
    session_id: UUID | str,
    *,
    limit: int = 20,
) -> list[dict[str, Any]]:
    """Return the most recent messages for a session in chronological order."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("chat/list_messages.sql"),
            (str(session_id), limit),
        )
        return await cur.fetchall()


async def list_user_identities(user_id: UUID | str) -> list[dict[str, Any]]:
    """Return linked channel identities for a user."""
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("users/list_identities.sql"), (str(user_id),))
        return await cur.fetchall()


async def create_auth_token(
    *,
    user_id: UUID | str,
    token_hash: str,
    purpose: str,
    expires_at: Any,
) -> dict[str, Any]:
    """Persist a hashed temporary token (login exchange or refresh)."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("auth/create_token.sql"),
            (str(user_id), token_hash, purpose, expires_at),
        )
        row = await cur.fetchone()
        assert row is not None
        return row


async def consume_auth_token(
    *,
    token_hash: str,
    purpose: str,
) -> dict[str, Any] | None:
    """Atomically mark a valid, unexpired, unused token as used and return it."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("auth/consume_token.sql"),
            (token_hash, purpose),
        )
        return await cur.fetchone()


async def revoke_auth_token(token_hash: str) -> bool:
    """Revoke a token by its SHA-256 hash."""
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("auth/revoke_token.sql"), (token_hash,))
        return (await cur.fetchone()) is not None


async def create_email_verification_code(
    *,
    challenge_id: UUID | str,
    user_id: UUID | str,
    purpose: str,
    code_hash: str,
    max_attempts: int,
    expires_at: Any,
) -> dict[str, Any]:
    """Invalidate prior unused codes for the same user/purpose and store a new hashed OTP."""
    async with pool.connection() as conn:
        await conn.execute(
            load_sql("auth/invalidate_email_codes.sql"),
            (str(user_id), purpose),
        )
        cur = await conn.execute(
            load_sql("auth/create_email_code.sql"),
            (str(challenge_id), str(user_id), purpose, code_hash, max_attempts, expires_at),
        )
        row = await cur.fetchone()
        assert row is not None
        return row


async def get_email_verification_code(challenge_id: UUID | str) -> dict[str, Any] | None:
    """Fetch an email verification challenge by ID."""
    async with pool.connection() as conn:
        cur = await conn.execute(load_sql("auth/get_email_code.sql"), (str(challenge_id),))
        return await cur.fetchone()


async def consume_email_verification_code(
    *,
    challenge_id: UUID | str,
    code_hash: str,
) -> dict[str, Any] | None:
    """Atomically consume a valid email verification code, or increment attempt count."""
    async with pool.connection() as conn:
        cur = await conn.execute(
            load_sql("auth/consume_email_code.sql"),
            (str(challenge_id), code_hash),
        )
        row = await cur.fetchone()
        if row is not None:
            return row
        await conn.execute(
            load_sql("auth/increment_email_code_attempt.sql"),
            (str(challenge_id),),
        )
        return None
