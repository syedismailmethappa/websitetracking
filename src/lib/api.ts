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

let onAuthFailureHandler: (() => void) | null = null;
let refreshInFlight: Promise<boolean> | null = null;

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

export async function checkBackendHealth(timeoutMs = 3000): Promise<BackendHealth> {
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
  try {
    // Never send an Authorization header on refresh; rely solely on the HttpOnly refresh cookie
    const res = await fetch(`${API_ORIGIN}/api/v1/auth/refresh/`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
    });
    return res.ok;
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

  const { workspaceId, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (fetchOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const isAuthExempt = isAuthExemptPath(path);
  if (isAuthExempt) {
    // Never send a stale Authorization header or workspace header on auth/health endpoints
    headers.delete('Authorization');
    headers.delete('X-Workspace-Id');
  } else if (workspaceId && !headers.has('X-Workspace-Id')) {
    headers.set('X-Workspace-Id', workspaceId);
  }

  const response = await fetch(`${API_ORIGIN}${path}`, {
    ...fetchOptions,
    credentials: path.startsWith('/api/health/') ? 'omit' : 'include',
    headers,
  });

  // Attempt single deduplicated refresh on 401 for protected endpoints only
  if (response.status === 401 && !isAuthExempt) {
    if (retryOnAuth) {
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
