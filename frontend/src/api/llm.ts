import { apiClient } from './client';
import type {
  LLMConfig,
  LLMConfigCreatePayload,
  LLMConfigUpdatePayload,
  LLMMetricsByModel,
  LLMMetricsDailyBucket,
  LLMMetricsGranularity,
  LLMMetricsSummary,
  LLMMetricsToolUsage,
  LLMStatus,
  LLMTestResult,
} from '../types/llm';

export interface LLMMetricsFilterParams {
  date_from?: string;
  date_to?: string;
  granularity?: LLMMetricsGranularity;
}

function buildMetricsQuery(filters: LLMMetricsFilterParams): string {
  const params = new URLSearchParams();
  if (filters.date_from) params.set('date_from', filters.date_from);
  if (filters.date_to) params.set('date_to', filters.date_to);
  if (filters.granularity) params.set('granularity', filters.granularity);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchLLMStatus(): Promise<LLMStatus> {
  return apiClient.get<LLMStatus>('/api/llm/status');
}

export async function fetchLLMConfigs(): Promise<LLMConfig[]> {
  const data = await apiClient.get<{ results: LLMConfig[] }>('/api/llm/configs');
  return data.results ?? [];
}

export async function createLLMConfig(payload: LLMConfigCreatePayload): Promise<LLMConfig> {
  return apiClient.post<LLMConfig>('/api/llm/configs', payload);
}

export async function updateLLMConfig(
  configId: string,
  payload: LLMConfigUpdatePayload,
): Promise<LLMConfig> {
  return apiClient.patch<LLMConfig>(`/api/llm/configs/${encodeURIComponent(configId)}`, payload);
}

export async function deleteLLMConfig(configId: string): Promise<{ deleted: boolean }> {
  return apiClient.delete<{ deleted: boolean }>(
    `/api/llm/configs/${encodeURIComponent(configId)}`,
  );
}

export async function testLLMConfig(configId: string): Promise<LLMTestResult> {
  return apiClient.post<LLMTestResult>(`/api/llm/configs/${encodeURIComponent(configId)}/test`);
}

export async function fetchLLMMetricsSummary(
  filters: Omit<LLMMetricsFilterParams, 'granularity'> = {},
): Promise<LLMMetricsSummary> {
  return apiClient.get<LLMMetricsSummary>(
    `/api/metrics/llm/summary${buildMetricsQuery(filters)}`,
  );
}

export async function fetchLLMMetricsDaily(
  filters: LLMMetricsFilterParams = {},
): Promise<LLMMetricsDailyBucket[]> {
  const data = await apiClient.get<{ results: LLMMetricsDailyBucket[] }>(
    `/api/metrics/llm/daily${buildMetricsQuery(filters)}`,
  );
  return data.results ?? [];
}

export async function fetchLLMMetricsByModel(
  filters: Omit<LLMMetricsFilterParams, 'granularity'> = {},
): Promise<LLMMetricsByModel[]> {
  const data = await apiClient.get<{ results: LLMMetricsByModel[] }>(
    `/api/metrics/llm/by-model${buildMetricsQuery(filters)}`,
  );
  return data.results ?? [];
}

export async function fetchLLMMetricsTools(
  filters: Omit<LLMMetricsFilterParams, 'granularity'> = {},
): Promise<LLMMetricsToolUsage[]> {
  const data = await apiClient.get<{ results: LLMMetricsToolUsage[] }>(
    `/api/metrics/llm/tools${buildMetricsQuery(filters)}`,
  );
  return data.results ?? [];
}
