import type { BackendHealth } from '../types';

const configuredOrigin = (import.meta.env.VITE_API_ORIGIN as string | undefined)?.trim() || '';

export const API_ORIGIN = configuredOrigin.replace(/\/+$/, '');
export const IS_API_CONFIGURED = API_ORIGIN.length > 0;

export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

export async function checkBackendHealth(timeoutMs = 3000): Promise<BackendHealth> {
  if (!IS_API_CONFIGURED) {
    return { status: 'unavailable' };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${API_ORIGIN}/api/health/`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { status: 'unavailable' };
    }
    const data = await res.json();
    return {
      status: data.status === 'ok' ? 'ok' : 'degraded',
      version: data.version,
      database: data.database,
      geminiConfigured: Boolean(data.gemini_configured),
      gmailConfigured: Boolean(data.gmail_configured),
      telegramConfigured: Boolean(data.telegram_configured),
    };
  } catch {
    return { status: 'unavailable' };
  } finally {
    window.clearTimeout(timer);
  }
}

async function refreshAccessCookie(): Promise<boolean> {
  if (!IS_API_CONFIGURED) return false;
  try {
    const res = await fetch(`${API_ORIGIN}/api/v1/auth/refresh/`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retryOnAuth = true
): Promise<T> {
  if (!IS_API_CONFIGURED) {
    throw new ApiError(503, 'Django backend origin (VITE_API_ORIGIN) is not configured in Preview Mode.');
  }

  const headers = new Headers(options.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const response = await fetch(`${API_ORIGIN}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (response.status === 401 && retryOnAuth && !path.includes('/auth/refresh/')) {
    const refreshed = await refreshAccessCookie();
    if (refreshed) {
      return apiRequest<T>(path, options, false);
    }
  }

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const payload = await response.json();
      detail = payload.detail || payload.error || detail;
    } catch {
      // Keep status fallback
    }
    throw new ApiError(response.status, detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

export function getApiEndpointUrl(path: string): string {
  return API_ORIGIN ? `${API_ORIGIN}${path}` : path;
}
