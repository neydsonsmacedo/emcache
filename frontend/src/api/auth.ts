import { apiClient } from './client';
import type { AuthTokenResponse, AuthUser } from '../types/auth';

export function exchangeToken(token: string): Promise<AuthTokenResponse> {
  return apiClient.post<AuthTokenResponse>(
    '/api/auth/exchange',
    { token },
    { skipAuthRefresh: true },
  );
}

export function refreshSession(): Promise<AuthTokenResponse> {
  return apiClient.post<AuthTokenResponse>('/api/auth/refresh', undefined, {
    skipAuthRefresh: true,
  });
}

export function logoutSession(): Promise<{ ok: boolean }> {
  return apiClient.post<{ ok: boolean }>('/api/auth/logout', undefined, {
    skipAuthRefresh: true,
  });
}

export function fetchMe(): Promise<AuthUser> {
  return apiClient.get<AuthUser>('/api/auth/me');
}
