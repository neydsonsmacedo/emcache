import { apiClient } from './client';
import type { AuthChallengeResponse, AuthTokenResponse, AuthUser } from '../types/auth';

export function registerAccount(payload: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthChallengeResponse> {
  return apiClient.post<AuthChallengeResponse>('/api/auth/register', payload, {
    skipAuthRefresh: true,
  });
}

export function loginWithPassword(payload: {
  email: string;
  password: string;
}): Promise<AuthChallengeResponse> {
  return apiClient.post<AuthChallengeResponse>('/api/auth/login', payload, {
    skipAuthRefresh: true,
  });
}

export function verifyEmailCode(payload: {
  challenge_id: string;
  code: string;
}): Promise<AuthTokenResponse> {
  return apiClient.post<AuthTokenResponse>('/api/auth/verify-email-code', payload, {
    skipAuthRefresh: true,
  });
}

export function resendEmailCode(challengeId: string): Promise<AuthChallengeResponse> {
  return apiClient.post<AuthChallengeResponse>(
    '/api/auth/resend-code',
    { challenge_id: challengeId },
    { skipAuthRefresh: true },
  );
}

export function changePassword(payload: {
  current_password: string;
  new_password: string;
}): Promise<{ ok: boolean }> {
  return apiClient.post<{ ok: boolean }>('/api/auth/change-password', payload);
}

export function forgotPassword(payload: { email: string }): Promise<AuthChallengeResponse> {
  return apiClient.post<AuthChallengeResponse>('/api/auth/forgot-password', payload, {
    skipAuthRefresh: true,
  });
}

export function resetPassword(payload: {
  challenge_id: string;
  code: string;
  new_password: string;
}): Promise<{ ok: boolean; detail: string }> {
  return apiClient.post<{ ok: boolean; detail: string }>('/api/auth/reset-password', payload, {
    skipAuthRefresh: true,
  });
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
