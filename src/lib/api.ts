import type { BackendHealth } from '../types';

const configuredOrigin = (import.meta.env.VITE_API_ORIGIN as string | undefined)?.trim() || '';

export const API_ORIGIN = configuredOrigin.replace(/\/+$/, '');
export const IS_API_CONFIGURED = API_ORIGIN.length > 0;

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
  if (workspaceId && !headers.has('X-Workspace-Id')) {
    headers.set('X-Workspace-Id', workspaceId);
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const response = await fetch(`${API_ORIGIN}${path}`, {
    ...fetchOptions,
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
