export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

let inMemoryAccessToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;
let refreshPromise: Promise<string | null> | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setOnUnauthorized(callback: (() => void) | null): void {
  onUnauthorizedCallback = callback;
}

const AUTH_NO_REFRESH_PATHS = new Set([
  '/api/auth/exchange',
  '/api/auth/refresh',
  '/api/auth/logout',
]);

async function extractErrorDetail(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { detail?: unknown; message?: unknown };
    if (typeof data.detail === 'string' && data.detail.trim()) {
      return data.detail;
    }
    if (typeof data.message === 'string' && data.message.trim()) {
      return data.message;
    }
  } catch {
    // Response body is not JSON; fall back to HTTP status text.
  }
  return response.statusText || `Erro HTTP ${response.status}`;
}

async function performTokenRefresh(): Promise<string | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        setAccessToken(null);
        return null;
      }

      const data = (await response.json()) as { access_token?: string };
      const newToken = data.access_token ?? null;
      setAccessToken(newToken);
      return newToken;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  skipAuthRefresh?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, headers: customHeaders, skipAuthRefresh = false, ...rest } = options;

  const buildHeaders = (tokenOverride?: string | null): Headers => {
    const headers = new Headers(customHeaders);
    const token = tokenOverride !== undefined ? tokenOverride : inMemoryAccessToken;

    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    if (body !== undefined && !(body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    return headers;
  };

  const serializedBody =
    body === undefined
      ? undefined
      : body instanceof FormData
        ? body
        : typeof body === 'string'
          ? body
          : JSON.stringify(body);

  let response = await fetch(path, {
    ...rest,
    credentials: 'include',
    headers: buildHeaders(),
    body: serializedBody,
  });

  if (
    response.status === 401 &&
    !skipAuthRefresh &&
    !AUTH_NO_REFRESH_PATHS.has(path)
  ) {
    const refreshedToken = await performTokenRefresh();
    if (refreshedToken) {
      response = await fetch(path, {
        ...rest,
        credentials: 'include',
        headers: buildHeaders(refreshedToken),
        body: serializedBody,
      });
    } else {
      setAccessToken(null);
      onUnauthorizedCallback?.();
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !AUTH_NO_REFRESH_PATHS.has(path)) {
      setAccessToken(null);
      onUnauthorizedCallback?.();
    }
    const detail = await extractErrorDetail(response);
    throw new ApiError(response.status, detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const apiClient = {
  get: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'GET' }),

  post: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'POST', body }),

  put: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'PUT', body }),

  patch: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'PATCH', body }),

  delete: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'DELETE' }),
};
