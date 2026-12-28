import { apiRequest } from './api';
import type {
  CheckIntervalMinutes,
  HttpMethod,
  JsonAssertion,
  Monitor,
  MonitorCheck,
  MonitorConfigEvent,
  MonitorStatus,
  MonitorType,
  WorkspaceRole,
} from '../types';

export interface ApiMonitorPayload {
  id: string;
  name: string;
  url: string;
  monitor_type: MonitorType;
  http_method: HttpMethod;
  expected_status_codes?: number[];
  timeout_seconds?: number;
  interval_minutes?: CheckIntervalMinutes;
  retry_threshold?: number;
  recovery_threshold?: number;
  response_threshold_ms?: number;
  tags?: string[];
  status?: MonitorStatus;
  is_active?: boolean;
  baseline_started_at?: string | null;
  historical_checks_count?: number;
  uptime_24h?: number | null;
  uptime_7d?: number | null;
  uptime_30d?: number | null;
  coverage_percent?: number | null;
  avg_response_ms?: number | null;
  last_status_code?: number | null;
  last_response_ms?: number | null;
  last_error_class?: string | null;
  last_checked_at?: string | null;
  notify_on_down?: boolean;
  notify_on_recovery?: boolean;
  notify_on_slow?: boolean;
  hasCredential?: boolean;
  credential_origin_mismatch?: boolean;
  custom_headers?: Record<string, string>;
  json_assertions?: JsonAssertion[];
  last_json_preview?: string;
}

export interface ApiMonitorCheckPayload {
  id: string;
  monitor: string;
  status: MonitorStatus;
  http_status: number | null;
  response_time_ms: number | null;
  dns_ms: number | null;
  tls_ms: number | null;
  error_classification: string | null;
  target_url_snapshot?: string;
  is_pre_baseline?: boolean;
  checked_at: string;
}

export interface ApiMonitorConfigEventPayload {
  id: string;
  action: string;
  actor_email: string;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export interface RunCheckResponse {
  check: ApiMonitorCheckPayload;
  monitor: ApiMonitorPayload;
}

export interface MonitorFormValues {
  name: string;
  url: string;
  method: HttpMethod;
  intervalMinutes: CheckIntervalMinutes;
  timeoutSeconds: number;
  expectedCodesInput: string;
  responseThresholdMs: number;
  retryThreshold: number;
  tagsInput: string;
  credentialHeader?: string;
  credentialValue?: string;
}

export const VALID_INTERVALS: CheckIntervalMinutes[] = [5, 10, 15, 30, 60];

export function isViewerRole(role?: WorkspaceRole | null): boolean {
  return role === 'viewer';
}

export function isMonitorPaused(monitor: Pick<Monitor, 'status' | 'isActive'>): boolean {
  return monitor.status === 'paused' || monitor.isActive === false;
}

export function mapApiMonitor(raw: ApiMonitorPayload): Monitor {
  return {
    id: raw.id,
    name: raw.name,
    url: raw.url,
    type: raw.monitor_type,
    method: raw.http_method,
    expectedStatusCodes: Array.isArray(raw.expected_status_codes) ? raw.expected_status_codes : [200],
    timeoutSeconds: raw.timeout_seconds ?? 10,
    intervalMinutes: (raw.interval_minutes ?? 5) as CheckIntervalMinutes,
    retryThreshold: raw.retry_threshold ?? 2,
    recoveryThreshold: raw.recovery_threshold ?? 2,
    responseThresholdMs: raw.response_threshold_ms ?? 1000,
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    status: raw.status ?? 'pending',
    uptime24h: raw.uptime_24h ?? null,
    uptime7d: raw.uptime_7d ?? null,
    uptime30d: raw.uptime_30d ?? null,
    coveragePercent: raw.coverage_percent ?? 0,
    avgResponseMs: raw.avg_response_ms ?? raw.last_response_ms ?? null,
    lastStatusCode: raw.last_status_code ?? null,
    dnsResolutionMs: null,
    tlsHandshakeMs: null,
    lastErrorClass: raw.last_error_class || null,
    lastCheckedAt: raw.last_checked_at ?? null,
    notifyOnDown: raw.notify_on_down ?? true,
    notifyOnRecovery: raw.notify_on_recovery ?? true,
    notifyOnSlow: raw.notify_on_slow ?? true,
    hasCredential: Boolean(raw.hasCredential),
    credentialOriginMismatch: Boolean(raw.credential_origin_mismatch),
    isActive: raw.is_active ?? raw.status !== 'paused',
    baselineStartedAt: raw.baseline_started_at ?? null,
    historicalChecksCount: raw.historical_checks_count ?? 0,
    customHeaders: raw.custom_headers ?? {},
    jsonAssertions: Array.isArray(raw.json_assertions) ? raw.json_assertions : [],
    lastJsonPreview: raw.last_json_preview || undefined,
  };
}

export function mapApiCheck(raw: ApiMonitorCheckPayload, monitorName: string): MonitorCheck {
  return {
    id: raw.id,
    monitorId: raw.monitor,
    monitorName,
    status: raw.status,
    httpStatus: raw.http_status,
    responseTimeMs: raw.response_time_ms,
    dnsMs: raw.dns_ms,
    tlsMs: raw.tls_ms,
    errorClassification: raw.error_classification || null,
    targetUrlSnapshot: raw.target_url_snapshot || undefined,
    isPreBaseline: Boolean(raw.is_pre_baseline),
    checkedAt: raw.checked_at,
  };
}

export function mapApiConfigEvent(raw: ApiMonitorConfigEventPayload): MonitorConfigEvent {
  return {
    id: raw.id,
    action: raw.action,
    actorEmail: raw.actor_email,
    metadata: raw.metadata ?? {},
    createdAt: raw.created_at,
  };
}

export function parseStatusCodes(input: string): number[] | null {
  const parts = input
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const codes: number[] = [];
  for (const part of parts) {
    if (!/^\d{3}$/.test(part)) return null;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 100 || num > 599) {
      return null;
    }
    if (!codes.includes(num)) codes.push(num);
  }
  return codes;
}

export function parseTagsInput(input: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of input.split(',')) {
    const cleaned = raw.trim().slice(0, 40);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(cleaned);
    if (tags.length >= 15) break;
  }
  return tags;
}

export function validateMonitorForm(values: MonitorFormValues): {
  ok: boolean;
  errors: Record<string, string>;
  parsedCodes?: number[];
  parsedTags?: string[];
} {
  const errors: Record<string, string> = {};
  const trimmedName = values.name.trim();
  const trimmedUrl = values.url.trim();

  if (!trimmedName) {
    errors.name = 'Monitor name is required.';
  } else if (trimmedName.length > 140) {
    errors.name = 'Monitor name must be 140 characters or fewer.';
  }

  if (!trimmedUrl) {
    errors.url = 'Website or API URL is required.';
  } else {
    try {
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        errors.url = 'Only http:// and https:// URLs are allowed.';
      }
    } catch {
      errors.url = 'Enter a valid public URL (e.g. https://api.example.com/health).';
    }
  }

  if (values.method !== 'GET' && values.method !== 'HEAD') {
    errors.http_method = 'HTTP method must be GET or HEAD.';
  }

  if (!VALID_INTERVALS.includes(values.intervalMinutes)) {
    errors.interval_minutes = 'Select a valid check interval (5, 10, 15, 30, or 60 min).';
  }

  if (!Number.isInteger(values.timeoutSeconds) || values.timeoutSeconds < 2 || values.timeoutSeconds > 30) {
    errors.timeout_seconds = 'Timeout must be between 2 and 30 seconds.';
  }

  if (!Number.isInteger(values.responseThresholdMs) || values.responseThresholdMs < 100 || values.responseThresholdMs > 30000) {
    errors.response_threshold_ms = 'Slow threshold must be between 100 and 30,000 ms.';
  }

  if (!Number.isInteger(values.retryThreshold) || values.retryThreshold < 1 || values.retryThreshold > 5) {
    errors.retry_threshold = 'Failure retry threshold must be between 1 and 5.';
  }

  const parsedCodes = parseStatusCodes(values.expectedCodesInput);
  if (!parsedCodes) {
    errors.expected_status_codes = 'Enter comma-separated HTTP status codes between 100 and 599.';
  }

  const parsedTags = parseTagsInput(values.tagsInput);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    parsedCodes: parsedCodes ?? undefined,
    parsedTags,
  };
}

export function buildMonitorPatchPayload(
  original: Monitor,
  values: MonitorFormValues
): { payload: Record<string, unknown>; urlChanged: boolean } {
  const parsedCodes = parseStatusCodes(values.expectedCodesInput) ?? original.expectedStatusCodes;
  const parsedTags = parseTagsInput(values.tagsInput);
  const nextUrl = values.url.trim();
  const nextName = values.name.trim();

  const payload: Record<string, unknown> = {};

  if (nextName !== original.name) payload.name = nextName;
  if (nextUrl !== original.url) payload.url = nextUrl;
  if (values.method !== original.method) payload.http_method = values.method;
  if (values.intervalMinutes !== original.intervalMinutes) payload.interval_minutes = values.intervalMinutes;
  if (values.timeoutSeconds !== original.timeoutSeconds) payload.timeout_seconds = values.timeoutSeconds;
  if (values.responseThresholdMs !== original.responseThresholdMs) {
    payload.response_threshold_ms = values.responseThresholdMs;
  }
  if (values.retryThreshold !== original.retryThreshold) payload.retry_threshold = values.retryThreshold;

  const origCodes = [...original.expectedStatusCodes].sort((a, b) => a - b).join(',');
  const nextCodes = [...parsedCodes].sort((a, b) => a - b).join(',');
  if (origCodes !== nextCodes) payload.expected_status_codes = parsedCodes;

  const origTags = original.tags.join(',');
  const nextTags = parsedTags.join(',');
  if (origTags !== nextTags) payload.tags = parsedTags;

  if (values.credentialValue && values.credentialValue.trim()) {
    payload.credentialHeader = (values.credentialHeader || 'Authorization').trim() || 'Authorization';
    payload.credentialValue = values.credentialValue.trim();
  }

  return {
    payload,
    urlChanged: nextUrl !== original.url,
  };
}

export function formatConfigEventLabel(event: MonitorConfigEvent): {
  title: string;
  detail: string;
} {
  const meta = event.metadata || {};
  switch (event.action) {
    case 'monitor.created':
      return {
        title: 'Monitor created',
        detail: typeof meta.url === 'string' ? meta.url : 'Initial baseline established',
      };
    case 'monitor.url_changed': {
      const prev = typeof meta.previous_url === 'string' ? meta.previous_url : 'Previous URL';
      const next = typeof meta.new_url === 'string' ? meta.new_url : 'New URL';
      const extra = meta.credential_origin_mismatch
        ? ' · Origin changed (stored credential paused until updated)'
        : '';
      return {
        title: 'Target URL changed · New baseline started',
        detail: `${prev} → ${next}${extra}`,
      };
    }
    case 'monitor.updated': {
      const fields = Array.isArray(meta.changed_fields)
        ? meta.changed_fields.map((f) => String(f).replace(/_/g, ' ')).join(', ')
        : 'Settings updated';
      return {
        title: 'Configuration updated',
        detail: fields || 'Settings updated',
      };
    }
    case 'monitor.paused':
      return {
        title: 'Monitor paused',
        detail: 'Scheduled checks suspended; historical records preserved.',
      };
    case 'monitor.resumed':
      return {
        title: 'Monitor resumed',
        detail: 'Scheduled checks re-enabled; baseline check queued.',
      };
    default:
      return {
        title: event.action,
        detail: '',
      };
  }
}

export type ApiRequestFn = typeof apiRequest;

export async function updateMonitor(
  monitorId: string,
  payload: Record<string, unknown>,
  workspaceId?: string,
  requestFn: ApiRequestFn = apiRequest
): Promise<Monitor> {
  const raw = await requestFn<ApiMonitorPayload>(`/api/v1/monitors/${monitorId}/`, {
    method: 'PATCH',
    workspaceId,
    body: JSON.stringify(payload),
  });
  return mapApiMonitor(raw);
}

export async function pauseMonitor(
  monitorId: string,
  workspaceId?: string,
  requestFn: ApiRequestFn = apiRequest
): Promise<Monitor> {
  const raw = await requestFn<ApiMonitorPayload>(`/api/v1/monitors/${monitorId}/pause/`, {
    method: 'POST',
    workspaceId,
  });
  return mapApiMonitor(raw);
}

export async function resumeMonitor(
  monitorId: string,
  workspaceId?: string,
  requestFn: ApiRequestFn = apiRequest
): Promise<Monitor> {
  const raw = await requestFn<ApiMonitorPayload>(`/api/v1/monitors/${monitorId}/resume/`, {
    method: 'POST',
    workspaceId,
  });
  return mapApiMonitor(raw);
}

export async function deleteMonitor(
  monitorId: string,
  workspaceId?: string,
  requestFn: ApiRequestFn = apiRequest
): Promise<void> {
  await requestFn<void>(`/api/v1/monitors/${monitorId}/`, {
    method: 'DELETE',
    workspaceId,
  });
}

export async function fetchMonitorChecks(
  monitorId: string,
  monitorName: string,
  workspaceId?: string,
  limit = 50,
  requestFn: ApiRequestFn = apiRequest
): Promise<MonitorCheck[]> {
  const rows = await requestFn<ApiMonitorCheckPayload[]>(
    `/api/v1/monitors/${monitorId}/checks/?limit=${Math.max(1, Math.min(limit, 100))}`,
    { workspaceId }
  );
  return rows.map((row) => mapApiCheck(row, monitorName));
}

export async function fetchMonitorConfigHistory(
  monitorId: string,
  workspaceId?: string,
  requestFn: ApiRequestFn = apiRequest
): Promise<MonitorConfigEvent[]> {
  const rows = await requestFn<ApiMonitorConfigEventPayload[]>(
    `/api/v1/monitors/${monitorId}/config-history/`,
    { workspaceId }
  );
  return rows.map(mapApiConfigEvent);
}
