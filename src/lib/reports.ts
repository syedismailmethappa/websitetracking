import { API_ORIGIN, IS_API_CONFIGURED, apiRequest } from './api';

export type ExportReportType =
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'monitor'
  | 'incidents'
  | 'ssl_domain'
  | 'custom';

export type CsvDatasetType = 'summary' | 'checks' | 'incidents' | 'ssl_domain';

export interface ReportTypeOption {
  value: ExportReportType;
  label: string;
  description: string;
  requiresMonitor?: boolean;
  defaultDays: number;
}

export const REPORT_TYPE_OPTIONS: ReportTypeOption[] = [
  { value: 'daily', label: 'Daily monitoring report', description: '24-hour availability, response times, and incidents.', defaultDays: 1 },
  { value: 'weekly', label: 'Weekly performance report', description: '7-day trends, latency percentiles, and SLA summary.', defaultDays: 7 },
  { value: 'monthly', label: 'Monthly uptime report', description: '30-day availability and honest coverage disclosure.', defaultDays: 30 },
  { value: 'monitor', label: 'Individual website/API report', description: 'Focused report for a single monitored service.', requiresMonitor: true, defaultDays: 30 },
  { value: 'incidents', label: 'Incident history report', description: 'Incident timeline, severities, and resolution durations.', defaultDays: 30 },
  { value: 'ssl_domain', label: 'SSL and domain expiry report', description: 'Certificate health, expiry dates, and domain warnings.', defaultDays: 30 },
  { value: 'custom', label: 'Custom date-range report', description: 'Flexible reporting window up to 92 days.', defaultDays: 14 },
];

export const CSV_DATASET_OPTIONS: Array<{ value: CsvDatasetType; label: string }> = [
  { value: 'summary', label: 'Service uptime & latency summary' },
  { value: 'checks', label: 'Monitor check history' },
  { value: 'incidents', label: 'Incident history' },
  { value: 'ssl_domain', label: 'SSL & domain expiry' },
];

export interface ReportQueryParams {
  reportType: ExportReportType;
  startDate?: string;
  endDate?: string;
  monitorId?: string;
  includeAi?: boolean;
  dataset?: CsvDatasetType;
  inline?: boolean;
}

export interface ReportPreviewData {
  reportType: ExportReportType;
  title: string;
  workspaceName: string;
  monitorFilterId: string | null;
  monitorFilterName: string;
  windowStart: string;
  windowEnd: string;
  windowStartIst: string;
  windowEndIst: string;
  generatedAtIst: string;
  timezone: string;
  checksTruncated: boolean;
  canManage: boolean;
  geminiConfigured: boolean;
  telegramConfigured: boolean;
  summary: {
    totalMonitors: number;
    online: number;
    degraded: number;
    offline: number;
    paused: number;
    unknown: number;
    totalChecks: number;
    uptimePercent: number | null;
    coveragePercent: number;
    avgResponseMs: number | null;
    p95ResponseMs: number | null;
    downtimeMinutes: number;
    activeIncidents: number;
    resolvedIncidents: number;
    sslWarnings: number;
    domainWarnings: number;
  };
  monitors: Array<{
    id: string;
    name: string;
    type: string;
    target: string;
    status: string;
    totalChecks: number;
    onlineChecks: number;
    degradedChecks: number;
    offlineChecks: number;
    uptimePercent: number | null;
    coveragePercent: number;
    avgResponseMs: number | null;
    p50Ms: number | null;
    p95Ms: number | null;
    p99Ms: number | null;
    downtimeMinutes: number;
    lastCheckedAtIst: string;
  }>;
  responseSeries: Array<{
    bucket: string;
    label: string;
    avgResponseMs: number | null;
    uptimePercent: number | null;
    checks: number;
  }>;
  statusCodes: Array<{ code: string; count: number }>;
  incidents: Array<{
    id: string;
    monitorName: string;
    title: string;
    severity: string;
    status: string;
    summary: string;
    startedAtIst: string;
    resolvedAtIst: string;
    durationMinutes: number | null;
    hasAiAnalysis: boolean;
  }>;
  sslCertificates: Array<{
    hostname: string;
    monitorName: string;
    issuer: string;
    validToIst: string;
    daysRemaining: number | null;
    hostnameMatch: boolean;
    warning: string;
  }>;
  domainRecords: Array<{
    domain: string;
    registrar: string;
    expiryDateIst: string;
    daysRemaining: number | null;
    warning: string;
  }>;
  includeAi: boolean;
  aiRecommendations: Array<{
    incidentTitle: string;
    monitorName: string;
    errorClassification: string;
    possibleRootCause: string;
    recommendedSteps: string[];
    severity: string;
  }>;
  aiDisclaimer: string;
}

export interface ReportHistoryItem {
  id: string;
  report_type: string;
  trigger_source: string;
  export_format: string;
  requested_by: string;
  monitor: string | null;
  monitor_name: string | null;
  period_key: string;
  window_start: string;
  window_end: string;
  status: 'pending' | 'sent' | 'failed' | 'skipped';
  stats_json: Record<string, unknown>;
  delivery_error: string;
  attempts: number;
  created_at: string;
  delivered_at: string | null;
}

export interface AnalyticsOverviewData {
  total_monitors: number;
  online: number;
  offline: number;
  degraded: number;
  total_checks_30d: number;
  average_response_ms: number | null;
  p95_response_ms: number | null;
  active_incidents: number;
  expiring_ssl: number;
  status_distribution: Array<{ code: string; count: number }>;
  monitors: Array<{
    id: string;
    name: string;
    status: string;
    type: string;
    checks_30d: number;
    uptime_24h: number | null;
    uptime_7d: number | null;
    uptime_30d: number | null;
    coverage_30d: number;
    avg_response_ms: number | null;
    p50_ms: number | null;
    p95_ms: number | null;
    p99_ms: number | null;
  }>;
}

export type ApiRequestFn = typeof apiRequest;

export function buildReportQueryString(params: ReportQueryParams): string {
  const qs = new URLSearchParams();
  qs.set('report_type', params.reportType);
  if (params.startDate) qs.set('start_date', params.startDate);
  if (params.endDate) qs.set('end_date', params.endDate);
  if (params.monitorId) qs.set('monitor_id', params.monitorId);
  if (params.includeAi) qs.set('include_ai', 'true');
  if (params.dataset) qs.set('dataset', params.dataset);
  if (params.inline) qs.set('inline', '1');
  return qs.toString();
}

export function validateReportDateRange(
  startDate?: string,
  endDate?: string,
  maxDays = 92
): string | null {
  if (!startDate && !endDate) return null;
  const s = startDate ? new Date(`${startDate}T00:00:00Z`) : null;
  const e = endDate ? new Date(`${endDate}T23:59:59Z`) : null;
  if (s && Number.isNaN(s.getTime())) return 'Start date is invalid.';
  if (e && Number.isNaN(e.getTime())) return 'End date is invalid.';
  if (s && e) {
    if (e.getTime() <= s.getTime()) return 'End date must be on or after start date.';
    const diffDays = (e.getTime() - s.getTime()) / 86_400_000;
    if (diffDays > maxDays + 1) return `Date range cannot exceed ${maxDays} days.`;
  }
  return null;
}

export function sanitizeReportFilename(name: string, ext: 'pdf' | 'csv'): string {
  const cleaned = String(name || 'pulsewatch-report')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80);
  const stem = cleaned || 'pulsewatch-report';
  return stem.toLowerCase().endsWith(`.${ext}`) ? stem : `${stem}.${ext}`;
}

export function parseContentDispositionFilename(
  header: string | null,
  fallback: string
): string {
  if (!header) return fallback;
  const match = /filename="?([^";\r\n]+)"?/i.exec(header);
  if (!match?.[1]) return fallback;
  const ext = fallback.toLowerCase().endsWith('.pdf') ? 'pdf' : 'csv';
  return sanitizeReportFilename(match[1].trim(), ext);
}

export async function fetchReportPreview(
  params: ReportQueryParams,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<ReportPreviewData> {
  const qs = buildReportQueryString(params);
  return requestFn<ReportPreviewData>(`/api/v1/reports/preview/?${qs}`, { workspaceId });
}

export async function fetchReportHistory(
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<ReportHistoryItem[]> {
  return requestFn<ReportHistoryItem[]>('/api/v1/reports/history/', { workspaceId });
}

export async function fetchAnalyticsOverview(
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<AnalyticsOverviewData> {
  return requestFn<AnalyticsOverviewData>('/api/v1/analytics/', { workspaceId });
}

export async function sendReportPdfToTelegram(
  params: ReportQueryParams,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<ReportHistoryItem> {
  return requestFn<ReportHistoryItem>('/api/v1/reports/send-telegram/', {
    method: 'POST',
    workspaceId,
    body: JSON.stringify({
      report_type: params.reportType,
      start_date: params.startDate || undefined,
      end_date: params.endDate || undefined,
      monitor_id: params.monitorId || undefined,
      include_ai: Boolean(params.includeAi),
    }),
  });
}

export async function fetchAuthenticatedReportBlob(
  kind: 'pdf' | 'csv',
  params: ReportQueryParams,
  workspaceId?: string | null,
  fetchImpl: typeof fetch = fetch,
  baseUrlOverride?: string
): Promise<{ blob: Blob; filename: string; truncated: boolean }> {
  const baseUrl = (baseUrlOverride ?? API_ORIGIN).replace(/\/+$/, '');
  if (!baseUrl && !IS_API_CONFIGURED && fetchImpl === fetch) {
    throw new Error('Django backend origin (VITE_API_ORIGIN) is not configured.');
  }
  const qs = buildReportQueryString(params);
  const path = kind === 'pdf' ? '/api/v1/reports/export/pdf/' : '/api/v1/reports/export/csv/';
  const headers = new Headers({
    Accept: kind === 'pdf' ? 'application/pdf' : 'text/csv',
    'X-Requested-With': 'XMLHttpRequest',
  });
  if (workspaceId) headers.set('X-Workspace-Id', workspaceId);

  const resp = await fetchImpl(`${baseUrl}${path}?${qs}`, {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!resp.ok) {
    let detail = `Export failed (HTTP ${resp.status}).`;
    try {
      const json = (await resp.json()) as Record<string, unknown>;
      if (typeof json.detail === 'string' && json.detail.trim()) {
        detail = json.detail.trim();
      } else if (typeof json.date_range === 'string') {
        detail = json.date_range;
      } else if (Array.isArray(json.date_range) && json.date_range[0]) {
        detail = String(json.date_range[0]);
      } else if (Array.isArray(json.monitor_id) && json.monitor_id[0]) {
        detail = String(json.monitor_id[0]);
      }
    } catch {
      // Keep default status error
    }
    throw new Error(detail);
  }
  const fallback = sanitizeReportFilename(`pulsewatch-${params.reportType}-report`, kind);
  const filename = parseContentDispositionFilename(resp.headers.get('Content-Disposition'), fallback);
  const truncated = resp.headers.get('X-PulseWatch-Truncated') === 'true';
  const blob = await resp.blob();
  return { blob, filename, truncated };
}
