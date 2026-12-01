import { apiClient } from './client';
import type {
  AnalyticsPeriod,
  AnalyticsSummary,
  AutoReconcileResult,
  CashflowBucket,
  CashflowGranularity,
  CategoryBreakdownItem,
  EntryType,
  Institution,
  InstitutionBreakdownItem,
  ManualStatus,
  ManualTransaction,
  ManualTransactionPayload,
  ReconciliationSuggestion,
  TransactionSource,
  UnifiedTransaction,
} from '../types/finance';

export interface AnalyticsFilterParams {
  period?: AnalyticsPeriod | '';
  date_from?: string;
  date_to?: string;
  institution_id?: string;
}

function buildAnalyticsQuery(
  filters: AnalyticsFilterParams,
  extra?: Record<string, string | undefined>,
): string {
  const search = new URLSearchParams();
  if (filters.period) {
    search.set('period', filters.period);
  }
  if (filters.date_from) {
    search.set('date_from', filters.date_from);
  }
  if (filters.date_to) {
    search.set('date_to', filters.date_to);
  }
  if (filters.institution_id) {
    search.set('institution_id', filters.institution_id);
  }
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value) {
        search.set(key, value);
      }
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchInstitutions(): Promise<Institution[]> {
  const data = await apiClient.get<{ results: Institution[] }>('/api/institutions');
  return data.results;
}

export async function fetchAnalyticsSummary(
  filters: AnalyticsFilterParams = {},
): Promise<AnalyticsSummary> {
  return apiClient.get<AnalyticsSummary>(
    `/api/analytics/summary${buildAnalyticsQuery(filters)}`,
  );
}

export async function fetchAnalyticsByCategory(
  filters: AnalyticsFilterParams = {},
  type: EntryType = 'DEBIT',
): Promise<CategoryBreakdownItem[]> {
  const data = await apiClient.get<{ results: CategoryBreakdownItem[] }>(
    `/api/analytics/by-category${buildAnalyticsQuery(filters, { type })}`,
  );
  return data.results;
}

export async function fetchAnalyticsByInstitution(
  filters: Omit<AnalyticsFilterParams, 'institution_id'> = {},
): Promise<InstitutionBreakdownItem[]> {
  const data = await apiClient.get<{ results: InstitutionBreakdownItem[] }>(
    `/api/analytics/by-institution${buildAnalyticsQuery(filters)}`,
  );
  return data.results;
}

export async function fetchAnalyticsCashflow(
  filters: AnalyticsFilterParams = {},
  granularity: CashflowGranularity = 'day',
): Promise<CashflowBucket[]> {
  const data = await apiClient.get<{ results: CashflowBucket[] }>(
    `/api/analytics/cashflow${buildAnalyticsQuery(filters, { granularity })}`,
  );
  return data.results;
}

export async function fetchUnifiedTransactions(params?: {
  institution_id?: string;
  source?: TransactionSource | '';
  limit?: number;
  offset?: number;
}): Promise<UnifiedTransaction[]> {
  const search = new URLSearchParams();
  if (params?.institution_id) {
    search.set('institution_id', params.institution_id);
  }
  if (params?.source) {
    search.set('source', params.source);
  }
  if (params?.limit !== undefined) {
    search.set('limit', String(params.limit));
  }
  if (params?.offset !== undefined) {
    search.set('offset', String(params.offset));
  }
  const qs = search.toString();
  const data = await apiClient.get<{ results: UnifiedTransaction[] }>(
    `/api/transactions${qs ? `?${qs}` : ''}`,
  );
  return data.results;
}

export async function fetchManualTransactions(params?: {
  status?: ManualStatus | '';
  limit?: number;
  offset?: number;
}): Promise<ManualTransaction[]> {
  const search = new URLSearchParams();
  if (params?.status) {
    search.set('status', params.status);
  }
  if (params?.limit !== undefined) {
    search.set('limit', String(params.limit));
  }
  if (params?.offset !== undefined) {
    search.set('offset', String(params.offset));
  }
  const qs = search.toString();
  const data = await apiClient.get<{ results: ManualTransaction[] }>(
    `/api/manual-transactions${qs ? `?${qs}` : ''}`,
  );
  return data.results;
}

export async function createManualTransaction(
  payload: ManualTransactionPayload,
): Promise<ManualTransaction> {
  return apiClient.post<ManualTransaction>('/api/manual-transactions', {
    ...payload,
    canal_entrada: payload.canal_entrada || 'manual',
  });
}

export async function updateManualTransaction(
  id: string,
  payload: ManualTransactionPayload,
): Promise<ManualTransaction> {
  return apiClient.patch<ManualTransaction>(`/api/manual-transactions/${id}`, payload);
}

export async function deleteManualTransaction(id: string): Promise<{ deleted: boolean }> {
  return apiClient.delete<{ deleted: boolean }>(`/api/manual-transactions/${id}`);
}

export async function fetchReconciliationSuggestions(params?: {
  manual_transaction_id?: string;
  date_window_days?: number;
}): Promise<ReconciliationSuggestion[]> {
  const search = new URLSearchParams();
  if (params?.manual_transaction_id) {
    search.set('manual_transaction_id', params.manual_transaction_id);
  }
  if (params?.date_window_days !== undefined) {
    search.set('date_window_days', String(params.date_window_days));
  }
  const qs = search.toString();
  const data = await apiClient.get<{ results: ReconciliationSuggestion[] }>(
    `/api/reconciliation/suggestions${qs ? `?${qs}` : ''}`,
  );
  return data.results;
}

export async function runAutoReconciliation(params?: {
  date_window_days?: number;
  min_score?: number;
}): Promise<AutoReconcileResult> {
  const search = new URLSearchParams();
  if (params?.date_window_days !== undefined) {
    search.set('date_window_days', String(params.date_window_days));
  }
  if (params?.min_score !== undefined) {
    search.set('min_score', String(params.min_score));
  }
  const qs = search.toString();
  return apiClient.post<AutoReconcileResult>(
    `/api/reconciliation/auto${qs ? `?${qs}` : ''}`,
  );
}

export async function reconcileManualTransaction(
  manualTransactionId: string,
  pluggyTransactionId: string,
): Promise<ManualTransaction> {
  return apiClient.post<ManualTransaction>(
    `/api/manual-transactions/${manualTransactionId}/reconcile`,
    { pluggy_transaction_id: pluggyTransactionId },
  );
}

export async function unreconcileManualTransaction(
  manualTransactionId: string,
): Promise<ManualTransaction> {
  return apiClient.delete<ManualTransaction>(
    `/api/manual-transactions/${manualTransactionId}/reconcile`,
  );
}
