export type EntryType = 'DEBIT' | 'CREDIT';
export type AnalyticsPeriod = 'day' | 'week' | 'month' | 'custom';
export type CashflowGranularity = 'day' | 'week' | 'month';
export type TransactionSource = 'pluggy' | 'manual';
export type ManualStatus = 'completo' | 'pendente';

export interface Institution {
  id: string;
  name: string;
  slug: string;
  pluggy_connector_id: number | null;
  kind: string;
}

export interface PluggyAccountBalance {
  id: string;
  name: string;
  type: string;
  subtype?: string | null;
  balance_cents: number;
  currency_code?: string | null;
  institution_name?: string | null;
}

export interface ManualWalletBalance {
  id?: string;
  name?: string;
  balance_cents: number;
  institution_name?: string | null;
}

export interface AnalyticsBalances {
  bank_balance_cents: number;
  manual_wallets_balance_cents: number;
  consolidated_balance_cents: number;
  credit_card_balance_cents: number;
  net_balance_cents: number;
  pluggy_accounts: PluggyAccountBalance[];
  manual_wallets: ManualWalletBalance[];
}

export interface AnalyticsPeriodTotals {
  date_from: string | null;
  date_to: string | null;
  total_income_cents: number;
  total_expense_cents: number;
  net_cents: number;
  transaction_count: number;
  pending_manual_count: number;
}

export interface AnalyticsSummary {
  balances: AnalyticsBalances;
  period: AnalyticsPeriodTotals;
}

export interface CategoryBreakdownItem {
  category: string;
  type: EntryType;
  total_cents: number;
  transaction_count: number;
}

export interface InstitutionBreakdownItem {
  institution_id: string | null;
  institution_name: string;
  total_income_cents: number;
  total_expense_cents: number;
  transaction_count: number;
}

export interface CashflowBucket {
  bucket_date: string;
  income_cents: number;
  expense_cents: number;
  net_cents: number;
  transaction_count: number;
}

export interface UnifiedTransaction {
  id: string;
  user_id: string;
  source: TransactionSource;
  occurred_at: string;
  transaction_date: string;
  amount_cents: number;
  currency_code: string | null;
  type: EntryType;
  status: string | null;
  description: string | null;
  category: string | null;
  payment_method: string | null;
  merchant_name: string | null;
  institution_id: string | null;
  institution_name: string | null;
  account_id: string | null;
  account_name: string | null;
  pluggy_transaction_id: string | null;
  created_at: string;
}

export interface ManualTransaction {
  id: string;
  user_id: string;
  data: string | null;
  valor: number | null;
  type: EntryType;
  categoria: string | null;
  tipo_transacao: string | null;
  origem: string | null;
  institution_id: string | null;
  institution_name?: string | null;
  pluggy_account_id: string | null;
  matched_pluggy_transaction_id: string | null;
  resumo_item: string | null;
  status: ManualStatus;
  dados_faltantes: string[];
  canal_entrada: string;
  raw_input: string | null;
  created_at: string;
  updated_at: string;
}

export interface ManualTransactionPayload {
  data?: string | null;
  valor_cents?: number | null;
  type?: EntryType;
  categoria?: string | null;
  tipo_transacao?: string | null;
  origem?: string | null;
  institution_id?: string | null;
  pluggy_account_id?: string | null;
  resumo_item?: string | null;
  canal_entrada?: string;
}

export interface PluggyCandidateTransaction {
  pluggy_transaction_id: string;
  description: string | null;
  amount_cents: number;
  type: EntryType;
  occurred_at: string;
  transaction_date?: string;
  category?: string | null;
  payment_method?: string | null;
  institution_id?: string | null;
  institution_name?: string | null;
  account_name?: string | null;
}

export interface ReconciliationCandidate {
  score: number;
  reasons: string[];
  pluggy_transaction: PluggyCandidateTransaction;
}

export interface ReconciliationSuggestion {
  manual_transaction: ManualTransaction;
  candidates: ReconciliationCandidate[];
}

export interface AutoReconcileResult {
  reconciled_count?: number;
  skipped_ambiguous?: number;
  reconciled?: Array<{
    manual_transaction_id?: string;
    pluggy_transaction_id?: string;
    score?: number;
  }>;
}
