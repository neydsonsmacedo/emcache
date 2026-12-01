import re
import unicodedata
from dataclasses import dataclass
from typing import Any

AGGREGATOR_CONNECTOR_IDS = {200}
AGGREGATOR_SLUGS = {"meupluggy", "meu-pluggy"}

GENERIC_CARD_NAMES = {
    "gold",
    "platinum",
    "black",
    "infinite",
    "signature",
    "classic",
    "standard",
    "internacional",
    "international",
    "nacional",
    "credit card",
    "cartao de credito",
    "mastercard",
    "visa",
    "elo",
    "amex",
}


@dataclass(frozen=True, slots=True)
class ResolvedInstitution:
    """Canonical representation of a resolved financial institution."""

    name: str
    slug: str
    bank_code: str | None = None


@dataclass(frozen=True, slots=True)
class _BankCatalogEntry:
    bank_code: str
    name: str
    slug: str
    aliases: tuple[str, ...]


# Canonical Brazilian bank / payment-institution catalog (COMPE + aliases).
_BANK_CATALOG: tuple[_BankCatalogEntry, ...] = (
    _BankCatalogEntry("001", "Banco do Brasil", "banco-do-brasil", ("banco do brasil", "bb")),
    _BankCatalogEntry("033", "Santander", "santander", ("santander", "banco santander")),
    _BankCatalogEntry("077", "Banco Inter", "banco-inter", ("banco inter", "inter")),
    _BankCatalogEntry("104", "Caixa Econômica", "caixa-economica", ("caixa economica", "caixa", "cef")),
    _BankCatalogEntry("208", "BTG Pactual", "btg-pactual", ("btg pactual", "btg")),
    _BankCatalogEntry("212", "Banco Original", "banco-original", ("banco original", "original")),
    _BankCatalogEntry("237", "Bradesco", "bradesco", ("bradesco", "banco bradesco")),
    _BankCatalogEntry(
        "260",
        "Nubank",
        "nubank",
        ("nubank", "nu pagamentos", "nu financeira", "nu invest", "nuconta", "nupay", "nu"),
    ),
    _BankCatalogEntry("290", "PagBank", "pagbank", ("pagbank", "pagseguro")),
    _BankCatalogEntry("323", "Mercado Pago", "mercado-pago", ("mercado pago", "mercadopago")),
    _BankCatalogEntry("336", "C6 Bank", "c6-bank", ("c6 bank", "banco c6", "c6bank")),
    _BankCatalogEntry("341", "Itaú", "itau", ("itau", "itau unibanco", "itau click", "itaucard")),
    _BankCatalogEntry("380", "PicPay", "picpay", ("picpay", "pic pay")),
    _BankCatalogEntry("403", "Cora", "cora", ("cora", "banco cora")),
    _BankCatalogEntry("422", "Banco Safra", "banco-safra", ("banco safra", "safra")),
    _BankCatalogEntry("655", "Banco BV", "banco-bv", ("banco bv", "bv financeira", "votorantim")),
    _BankCatalogEntry("735", "Neon", "neon", ("neon", "neon pagamentos", "banco neon")),
    _BankCatalogEntry("748", "Sicredi", "sicredi", ("sicredi",)),
    _BankCatalogEntry("756", "Sicoob", "sicoob", ("sicoob",)),
)

_BY_BANK_CODE: dict[str, _BankCatalogEntry] = {
    entry.bank_code: entry for entry in _BANK_CATALOG
}

# Longer aliases first to avoid partial shadowing (e.g. "banco inter" before "inter").
_SORTED_ALIASES: list[tuple[str, _BankCatalogEntry]] = sorted(
    ((alias, entry) for entry in _BANK_CATALOG for alias in entry.aliases),
    key=lambda pair: len(pair[0]),
    reverse=True,
)

_LEGAL_SUFFIX_RE = re.compile(
    r"\b(?:instituicao de pagamento|instituicao financeira|banco multiplo|s\.?a\.?|s/a|ltda|me|epp)\b",
    re.IGNORECASE,
)


def _normalize_ascii(value: str) -> str:
    normalized = unicodedata.normalize("NFKD", value)
    ascii_only = normalized.encode("ascii", "ignore").decode("ascii")
    return re.sub(r"\s+", " ", ascii_only).strip().lower()


def slugify_institution(value: str) -> str:
    """Normalize an institution name into an ASCII URL-safe slug."""
    ascii_text = _normalize_ascii(value)
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_text).strip("-")
    return slug or "institution"


def is_aggregator_connector(
    connector_id: int | None,
    connector_name: str | None = None,
) -> bool:
    """Return True when the Pluggy connector is an aggregator like MeuPluggy."""
    if connector_id in AGGREGATOR_CONNECTOR_IDS:
        return True
    if connector_name:
        slug = slugify_institution(connector_name)
        if slug in AGGREGATOR_SLUGS:
            return True
    return False


def extract_compe_code(transfer_number: str | None) -> str | None:
    """Extract the 3-digit COMPE bank code from Pluggy bankData.transferNumber."""
    if not transfer_number or not isinstance(transfer_number, str):
        return None
    match = re.match(r"^\s*(\d{3})\s*/", transfer_number)
    if not match:
        return None
    return match.group(1)


def resolve_by_bank_code(bank_code: str | None) -> ResolvedInstitution | None:
    """Resolve a canonical institution from its 3-digit COMPE bank code."""
    if not bank_code:
        return None
    entry = _BY_BANK_CODE.get(bank_code.strip().zfill(3))
    if not entry:
        return None
    return ResolvedInstitution(name=entry.name, slug=entry.slug, bank_code=entry.bank_code)


def resolve_by_alias(text: str | None) -> ResolvedInstitution | None:
    """Match an institution name/origem/account label against known bank aliases."""
    if not text or not text.strip():
        return None
    norm = _normalize_ascii(text)
    if not norm or norm in AGGREGATOR_SLUGS or "meupluggy" in norm:
        return None

    for alias, entry in _SORTED_ALIASES:
        # Match whole token/phrase boundaries so "bb" or "inter" doesn't match inside words.
        pattern = rf"(?<![a-z0-9]){re.escape(alias)}(?![a-z0-9])"
        if re.search(pattern, norm):
            return ResolvedInstitution(
                name=entry.name,
                slug=entry.slug,
                bank_code=entry.bank_code,
            )
    return None


def _clean_bank_account_name(raw_name: str | None) -> str | None:
    if not raw_name:
        return None
    cleaned = re.sub(r"\([^)]*\)", "", raw_name)
    cleaned = _LEGAL_SUFFIX_RE.sub("", cleaned)
    cleaned = re.sub(r"[-–—]+$", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" -–—.,")
    if not cleaned:
        return None
    norm = _normalize_ascii(cleaned)
    if norm in AGGREGATOR_SLUGS or norm in GENERIC_CARD_NAMES or "meupluggy" in norm:
        return None
    return cleaned.title() if cleaned.isupper() else cleaned


def _unwrap_account_payload(account: dict[str, Any]) -> dict[str, Any]:
    raw = account.get("raw_payload")
    if isinstance(raw, dict) and raw:
        merged = dict(raw)
        if not merged.get("type") and account.get("type"):
            merged["type"] = account["type"]
        if not merged.get("name") and account.get("name"):
            merged["name"] = account["name"]
        return merged
    return account


def resolve_institution_from_accounts(
    accounts: list[dict[str, Any]],
) -> ResolvedInstitution | None:
    """Infer the real bank institution from a Pluggy item's accounts.

    Checks COMPE codes in ``bankData.transferNumber`` first, then known bank
    aliases in ``name`` / ``marketingName`` (prioritizing BANK accounts over
    CREDIT accounts), and finally a sanitized BANK account name fallback.
    """
    if not accounts:
        return None

    unwrapped = [_unwrap_account_payload(acc) for acc in accounts]
    # Prioritize BANK accounts before CREDIT accounts.
    ordered = sorted(
        unwrapped,
        key=lambda acc: 0 if str(acc.get("type") or "").upper() == "BANK" else 1,
    )

    # 1. Highest confidence: COMPE code in bankData.transferNumber.
    for acc in ordered:
        bank_data = acc.get("bankData") or {}
        if isinstance(bank_data, dict):
            compe = extract_compe_code(bank_data.get("transferNumber"))
            if compe:
                resolved = resolve_by_bank_code(compe)
                if resolved:
                    return resolved

    # 2. Alias matching on account name / marketingName.
    for acc in ordered:
        for candidate in (acc.get("name"), acc.get("marketingName")):
            resolved = resolve_by_alias(candidate)
            if resolved:
                return resolved

    # 3. Clean fallback from BANK account name when bank is outside catalog.
    for acc in ordered:
        if str(acc.get("type") or "").upper() != "BANK":
            continue
        cleaned = _clean_bank_account_name(acc.get("name") or acc.get("marketingName"))
        if cleaned:
            return ResolvedInstitution(
                name=cleaned,
                slug=slugify_institution(cleaned),
                bank_code=None,
            )

    return None
