import { apiClient } from './client';
import type {
  PluggyAccount,
  PluggyConnectTokenResponse,
  PluggyItem,
  PluggyRefreshResponse,
  PluggyRegisterItemResponse,
  PluggySyncResponse,
} from '../types/openFinance';

export async function fetchPluggyItems(): Promise<PluggyItem[]> {
  const data = await apiClient.get<{ results: PluggyItem[] }>('/api/pluggy/items');
  return data.results ?? [];
}

export async function fetchPluggyAccounts(itemId?: string): Promise<PluggyAccount[]> {
  const query = itemId ? `?item_id=${encodeURIComponent(itemId)}` : '';
  const data = await apiClient.get<{ results: PluggyAccount[] }>(`/api/pluggy/accounts${query}`);
  return data.results ?? [];
}

export async function createPluggyConnectToken(itemId?: string): Promise<string> {
  const payload = itemId ? { itemId } : {};
  const data = await apiClient.post<PluggyConnectTokenResponse>('/api/pluggy/connect-token', payload);
  return data.accessToken;
}

export async function registerPluggyItem(itemId: string): Promise<PluggyRegisterItemResponse> {
  return apiClient.post<PluggyRegisterItemResponse>('/api/pluggy/items', { itemId });
}

export async function syncPluggyItem(
  itemId: string,
  dateFrom?: string,
): Promise<PluggySyncResponse> {
  const query = dateFrom ? `?date_from=${encodeURIComponent(dateFrom)}` : '';
  return apiClient.post<PluggySyncResponse>(
    `/api/pluggy/items/${encodeURIComponent(itemId)}/sync${query}`,
  );
}

export async function refreshPluggyItem(
  itemId: string,
  wait = false,
): Promise<PluggyRefreshResponse> {
  const query = wait ? '?wait=true' : '';
  return apiClient.post<PluggyRefreshResponse>(
    `/api/pluggy/items/${encodeURIComponent(itemId)}/refresh${query}`,
  );
}

export async function updatePluggyItemInstitution(
  itemId: string,
  payload: { institution_id?: string | null; institution_name?: string | null },
): Promise<PluggyItem> {
  return apiClient.patch<PluggyItem>(
    `/api/pluggy/items/${encodeURIComponent(itemId)}/institution`,
    payload,
  );
}
