from app.institution_resolver import (
    extract_compe_code,
    is_aggregator_connector,
    resolve_by_alias,
    resolve_institution_from_accounts,
)


def test_is_aggregator_connector():
    assert is_aggregator_connector(200, "MeuPluggy") is True
    assert is_aggregator_connector(200, None) is True
    assert is_aggregator_connector(None, "Meu Pluggy") is True
    assert is_aggregator_connector(212, "Nubank") is False
    assert is_aggregator_connector(201, "Itaú") is False


def test_extract_compe_code():
    assert extract_compe_code("380/0001/01639578-6") == "380"
    assert extract_compe_code("260/0001/02923136-5") == "260"
    assert extract_compe_code("341/7385/00063812-2") == "341"
    assert extract_compe_code("077/0001/05433901-4") == "077"
    assert extract_compe_code(None) is None
    assert extract_compe_code("invalid") is None


def test_resolve_institution_from_real_meupluggy_accounts():
    # PicPay (BANK + CREDIT)
    picpay = resolve_institution_from_accounts(
        [
            {
                "type": "CREDIT",
                "name": "PIC PAY MASTERCARD GOLD",
                "bankData": None,
            },
            {
                "type": "BANK",
                "name": "PICPAY INSTITUIÇÃO DE PAGAMENTO S.A",
                "bankData": {"transferNumber": "380/0001/01639578-6"},
            },
        ]
    )
    assert picpay is not None
    assert picpay.name == "PicPay"
    assert picpay.bank_code == "380"

    # Nubank (BANK + generic platinum card)
    nubank = resolve_institution_from_accounts(
        [
            {"type": "CREDIT", "name": "platinum", "bankData": None},
            {
                "type": "BANK",
                "name": "Nu Pagamentos S.A. - Instituição de Pagamento",
                "bankData": {"transferNumber": "260/0001/02923136-5"},
            },
        ]
    )
    assert nubank is not None
    assert nubank.name == "Nubank"
    assert nubank.bank_code == "260"

    # Itaú
    itau = resolve_institution_from_accounts(
        [
            {
                "type": "BANK",
                "name": "itau",
                "bankData": {"transferNumber": "341/7385/00063812-2"},
            }
        ]
    )
    assert itau is not None
    assert itau.name == "Itaú"
    assert itau.bank_code == "341"

    # Banco Inter (with DB raw_payload wrapper)
    inter = resolve_institution_from_accounts(
        [
            {
                "type": "CREDIT",
                "name": "GOLD",
                "raw_payload": {"type": "CREDIT", "name": "GOLD", "bankData": None},
            },
            {
                "type": "BANK",
                "name": "BANCO INTER",
                "raw_payload": {
                    "type": "BANK",
                    "name": "BANCO INTER",
                    "bankData": {"transferNumber": "077/0001/05433901-4"},
                },
            },
        ]
    )
    assert inter is not None
    assert inter.name == "Banco Inter"
    assert inter.bank_code == "077"


def test_resolve_generic_credit_only_returns_none():
    resolved = resolve_institution_from_accounts(
        [{"type": "CREDIT", "name": "GOLD", "bankData": None}]
    )
    assert resolved is None


def test_resolve_unknown_bank_sanitizes_legal_suffix():
    resolved = resolve_institution_from_accounts(
        [{"type": "BANK", "name": "Banco Regional S.A.", "bankData": None}]
    )
    assert resolved is not None
    assert resolved.name == "Banco Regional"
    assert resolved.slug == "banco-regional"
    assert resolved.bank_code is None


def test_resolve_by_alias():
    assert resolve_by_alias("Nubank").name == "Nubank"
    assert resolve_by_alias("nu").name == "Nubank"
    assert resolve_by_alias("itau").name == "Itaú"
    assert resolve_by_alias("Inter").name == "Banco Inter"
    assert resolve_by_alias("MeuPluggy") is None
