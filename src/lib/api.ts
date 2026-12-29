import type { BackendHealth } from '../types';

const configuredOrigin = (import.meta.env?.VITE_API_ORIGIN as string | undefined)?.trim() || '';

export const API_ORIGIN = configuredOrigin.replace(/\/+$/, '');
export const IS_API_CONFIGURED = API_ORIGIN.length > 0;

const AUTH_EXEMPT_PATHS = [
  '/api/health/',
  '/api/v1/auth/login/',
  '/api/v1/auth/register/',
  '/api/v1/auth/refresh/',
  '/api/v1/auth/logout/',
  '/api/v1/auth/forgot-password/',
];

const SESSION_ACCESS_KEY = 'pulsewatch-session-access';
const SESSION_REFRESH_KEY = 'pulsewatch-session-refresh';
const SESSION_COOKIES_BLOCKED_KEY = 'pulsewatch-cookies-blocked';

let onAuthFailureHandler: (() => void) | null = null;
let refreshInFlight: Promise<boolean> | null = null;
let inMemoryAccessToken = '';
let inMemoryRefreshToken = '';
let cookiesBlocked = false;

function hydrateSessionFallback(): void {
  try {
    if (sessionStorage.getItem(SESSION_COOKIES_BLOCKED_KEY) === '1') {
      cookiesBlocked = true;
      if (!inMemoryAccessToken) {
        inMemoryAccessToken = sessionStorage.getItem(SESSION_ACCESS_KEY) || '';
      }
      if (!inMemoryRefreshToken) {
        inMemoryRefreshToken = sessionStorage.getItem(SESSION_REFRESH_KEY) || '';
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

hydrateSessionFallback();

export function setFallbackAuthTokens(access?: string | null, refresh?: string | null): void {
  inMemoryAccessToken = (access || '').trim();
  inMemoryRefreshToken = (refresh || '').trim();
  if (cookiesBlocked) {
    try {
      if (inMemoryAccessToken) sessionStorage.setItem(SESSION_ACCESS_KEY, inMemoryAccessToken);
      else sessionStorage.removeItem(SESSION_ACCESS_KEY);
      if (inMemoryRefreshToken) sessionStorage.setItem(SESSION_REFRESH_KEY, inMemoryRefreshToken);
      else sessionStorage.removeItem(SESSION_REFRESH_KEY);
    } catch {
      // Ignore storage access errors
    }
  }
}

function markCookiesBlocked(): void {
  cookiesBlocked = true;
  try {
    sessionStorage.setItem(SESSION_COOKIES_BLOCKED_KEY, '1');
    if (inMemoryAccessToken) sessionStorage.setItem(SESSION_ACCESS_KEY, inMemoryAccessToken);
    if (inMemoryRefreshToken) sessionStorage.setItem(SESSION_REFRESH_KEY, inMemoryRefreshToken);
  } catch {
    // Ignore storage access errors
  }
}

export function clearFallbackAuthTokens(): void {
  inMemoryAccessToken = '';
  inMemoryRefreshToken = '';
  cookiesBlocked = false;
  refreshInFlight = null;
  try {
    sessionStorage.removeItem(SESSION_ACCESS_KEY);
    sessionStorage.removeItem(SESSION_REFRESH_KEY);
    sessionStorage.removeItem(SESSION_COOKIES_BLOCKED_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function setAuthFailureHandler(handler: (() => void) | null): void {
  onAuthFailureHandler = handler;
}

export class ApiError extends Error {
  status: number;
  detail: string;
  fieldErrors: Record<string, string>;
  constructor(status: number, detail: string, fieldErrors: Record<string, string> = {}) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.fieldErrors = fieldErrors;
  }
}

function isAuthExemptPath(path: string): boolean {
  return AUTH_EXEMPT_PATHS.some((exempt) => path.startsWith(exempt));
}

function parseDrfErrorPayload(
  payload: unknown,
  fallback: string
): { detail: string; fieldErrors: Record<string, string> } {
  if (!payload || typeof payload !== 'object') {
    return { detail: fallback, fieldErrors: {} };
  }
  const obj = payload as Record<string, unknown>;
  const fieldErrors: Record<string, string> = {};

  if (typeof obj.detail === 'string' && obj.detail.trim()) {
    return { detail: obj.detail.trim(), fieldErrors };
  }
  if (typeof obj.error === 'string' && obj.error.trim()) {
    return { detail: obj.error.trim(), fieldErrors };
  }

  const messages: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    let text = '';
    if (Array.isArray(value)) {
      text = value.map((v) => String(v)).join(' ');
    } else if (typeof value === 'string') {
      text = value;
    } else if (value && typeof value === 'object') {
      text = JSON.stringify(value);
    }
    if (text) {
      fieldErrors[key] = text;
      messages.push(key === 'non_field_errors' ? text : `${key}: ${text}`);
    }
  }

  return {
    detail: messages.length > 0 ? messages.join(' | ') : fallback,
    fieldErrors,
  };
}

export async function checkBackendHealth(timeoutMs = 10000): Promise<BackendHealth> {
  if (!IS_API_CONFIGURED) {
    return { status: 'unavailable' };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Public health endpoint: never send Authorization header or stale cookies
    const res = await fetch(`${API_ORIGIN}/api/health/`, {
      method: 'GET',
      credentials: 'omit',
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

async function performRefreshRequest(): Promise<boolean> {
  if (!IS_API_CONFIGURED) return false;
  hydrateSessionFallback();
  try {
    // Prefer HttpOnly refresh cookie; fall back to body refresh token if browser blocks cross-site cookies
    const sendBodyFallback = cookiesBlocked && Boolean(inMemoryRefreshToken);
    const res = await fetch(`${API_ORIGIN}/api/v1/auth/refresh/`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: sendBodyFallback ? JSON.stringify({ refresh: inMemoryRefreshToken }) : undefined,
    });

    if (res.ok) {
      try {
        const data = (await res.json()) as { access?: string; refresh?: string };
        if (data?.access || data?.refresh) {
          setFallbackAuthTokens(data.access, data.refresh);
        }
      } catch {
        // Ignore empty body
      }
      return true;
    }

    // Cookie refresh failed (e.g. third-party cookies blocked on this device); try fallback refresh token once
    if (!sendBodyFallback && inMemoryRefreshToken) {
      const fallbackRes = await fetch(`${API_ORIGIN}/api/v1/auth/refresh/`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ refresh: inMemoryRefreshToken }),
      });
      if (fallbackRes.ok) {
        markCookiesBlocked();
        try {
          const data = (await fallbackRes.json()) as { access?: string; refresh?: string };
          if (data?.access || data?.refresh) {
            setFallbackAuthTokens(data.access, data.refresh);
          }
        } catch {
          // Ignore empty body
        }
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

async function refreshAccessCookieOnce(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = performRefreshRequest().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

export interface ApiRequestOptions extends RequestInit {
  workspaceId?: string | null;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
  retryOnAuth = true
): Promise<T> {
  if (!IS_API_CONFIGURED) {
    throw new ApiError(503, 'Django backend origin (VITE_API_ORIGIN) is not configured in Preview Mode.');
  }

  hydrateSessionFallback();
  const { workspaceId, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (fetchOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const isAuthExempt = isAuthExemptPath(path);
  let sentBearerFallback = false;
  if (isAuthExempt) {
    // Never send a stale Authorization header or workspace header on auth/health endpoints
    headers.delete('Authorization');
    headers.delete('X-Workspace-Id');
  } else {
    if (workspaceId && !headers.has('X-Workspace-Id')) {
      headers.set('X-Workspace-Id', workspaceId);
    }
    if (cookiesBlocked && inMemoryAccessToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
      sentBearerFallback = true;
    }
  }

  const response = await fetch(`${API_ORIGIN}${path}`, {
    ...fetchOptions,
    credentials: path.startsWith('/api/health/') ? 'omit' : 'include',
    headers,
  });

  // Attempt Bearer fallback (if cookies were blocked on this device) or refresh rotation on 401
  if (response.status === 401 && !isAuthExempt) {
    if (retryOnAuth) {
      if (!sentBearerFallback && inMemoryAccessToken) {
        markCookiesBlocked();
        return apiRequest<T>(path, options, true);
      }
      const refreshed = await refreshAccessCookieOnce();
      if (refreshed) {
        return apiRequest<T>(path, options, false);
      }
    }
    if (onAuthFailureHandler) {
      onAuthFailureHandler();
    }
  }

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    let fieldErrors: Record<string, string> = {};
    try {
      const payload = await response.json();
      const parsed = parseDrfErrorPayload(payload, detail);
      detail = parsed.detail;
      fieldErrors = parsed.fieldErrors;
    } catch {
      // Keep status fallback
    }
    throw new ApiError(response.status, detail, fieldErrors);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

export function getApiEndpointUrl(path: string): string {
  return API_ORIGIN ? `${API_ORIGIN}${path}` : path;
}
