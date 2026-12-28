import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { DEMO_MONITORS } from '../../lib/demoData';
import type {
  CheckIntervalMinutes,
  HttpMethod,
  JsonAssertion,
  Monitor,
  MonitorCheck,
  MonitorStatus,
  MonitorType,
} from '../../types';
import { MonitorStatusText } from '../../components/common/StatusText';
import { formatISTShort, redactSecretsInText } from '../../lib/utils';

interface ApiMonitorPayload {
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
  custom_headers?: Record<string, string>;
  json_assertions?: JsonAssertion[];
  last_json_preview?: string;
}

interface ApiMonitorCheckPayload {
  id: string;
  monitor: string;
  status: MonitorStatus;
  http_status: number | null;
  response_time_ms: number | null;
  dns_ms: number | null;
  tls_ms: number | null;
  error_classification: string | null;
  checked_at: string;
}

interface RunCheckResponse {
  check: ApiMonitorCheckPayload;
  monitor: ApiMonitorPayload;
}

function mapApiMonitor(raw: ApiMonitorPayload): Monitor {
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
    customHeaders: raw.custom_headers ?? {},
    jsonAssertions: Array.isArray(raw.json_assertions) ? raw.json_assertions : [],
    lastJsonPreview: raw.last_json_preview || undefined,
  };
}

function mapApiCheck(raw: ApiMonitorCheckPayload, monitorName: string): MonitorCheck {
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
    checkedAt: raw.checked_at,
  };
}

function parseStatusCodes(input: string): number[] | null {
  const parts = input
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const codes: number[] = [];
  for (const part of parts) {
    const num = Number(part);
    if (!Number.isInteger(num) || num < 100 || num > 599) {
      return null;
    }
    if (!codes.includes(num)) codes.push(num);
  }
  return codes;
}

export function MonitorsPage({ defaultType }: { defaultType: MonitorType }) {
  const { mode, activeWorkspace, isAuthenticated, checkingHealth } = useAuth();
  const queryClient = useQueryClient();
  const isLive = mode === 'live';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedMonitor, setSelectedMonitor] = useState<Monitor | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // Page-level feedback banners
  const [successBanner, setSuccessBanner] = useState<{
    message: string;
    monitor?: Monitor;
  } | null>(null);
  const [actionError, setActionError] = useState<string>('');
  const [lastCheckFeedback, setLastCheckFeedback] = useState<MonitorCheck | null>(null);
  const [runningMonitorId, setRunningMonitorId] = useState<string | null>(null);

  // Create form state
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [method, setMethod] = useState<HttpMethod>('GET');
  const [intervalMinutes, setIntervalMinutes] = useState<CheckIntervalMinutes>(5);
  const [timeoutSeconds, setTimeoutSeconds] = useState(10);
  const [retryThreshold, setRetryThreshold] = useState(2);
  const [responseThresholdMs, setResponseThresholdMs] = useState(1000);
  const [expectedCodes, setExpectedCodes] = useState('200, 204');
  const [tagsInput, setTagsInput] = useState('');
  const [jsonField, setJsonField] = useState('');
  const [jsonValue, setJsonValue] = useState('');
  const [credentialHeader, setCredentialHeader] = useState('Authorization');
  const [credentialValue, setCredentialValue] = useState('');
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const monitorsQueryKey = ['monitors', activeWorkspace?.id ?? 'default', defaultType] as const;

  // Fetch real monitors from Django when live and authenticated
  const monitorsQuery = useQuery({
    queryKey: monitorsQueryKey,
    enabled: isLive && isAuthenticated && !checkingHealth,
    retry: (failureCount, err) =>
      !(err instanceof ApiError && (err.status === 401 || err.status === 403)) && failureCount < 1,
    queryFn: async () => {
      const payload = await apiRequest<ApiMonitorPayload[] | { results: ApiMonitorPayload[] }>(
        `/api/v1/monitors/?monitor_type=${defaultType}`,
        { workspaceId: activeWorkspace?.id }
      );
      const list = Array.isArray(payload) ? payload : payload.results ?? [];
      return list.map(mapApiMonitor);
    },
  });

  // Fetch real persisted checks for inspected monitor when live and authenticated
  const checksQuery = useQuery({
    queryKey: ['monitor-checks', activeWorkspace?.id ?? 'default', selectedMonitor?.id ?? 'none'],
    enabled: isLive && isAuthenticated && !checkingHealth && Boolean(selectedMonitor?.id),
    retry: (failureCount, err) =>
      !(err instanceof ApiError && (err.status === 401 || err.status === 403)) && failureCount < 1,
    queryFn: async () => {
      const monitorId = selectedMonitor!.id;
      const rows = await apiRequest<ApiMonitorCheckPayload[]>(
        `/api/v1/monitors/${monitorId}/checks/`,
        { workspaceId: activeWorkspace?.id }
      );
      return rows.map((row) => mapApiCheck(row, selectedMonitor!.name));
    },
  });

  const allMonitors = useMemo(() => {
    if (isLive) {
      return monitorsQuery.data ?? [];
    }
    return DEMO_MONITORS.filter((m) => m.type === defaultType);
  }, [isLive, monitorsQuery.data, defaultType]);

  const filtered = useMemo(() => {
    return allMonitors
      .filter((m) => (statusFilter === 'all' ? true : m.status === statusFilter))
      .filter((m) => {
        const q = search.trim().toLowerCase();
        if (!q) return true;
        return (
          m.name.toLowerCase().includes(q) ||
          m.url.toLowerCase().includes(q) ||
          m.tags.some((t) => t.toLowerCase().includes(q))
        );
      });
  }, [allMonitors, search, statusFilter]);

  const resetCreateForm = () => {
    setName('');
    setUrl('');
    setMethod('GET');
    setIntervalMinutes(5);
    setTimeoutSeconds(10);
    setRetryThreshold(2);
    setResponseThresholdMs(1000);
    setExpectedCodes('200, 204');
    setTagsInput('');
    setJsonField('');
    setJsonValue('');
    setCredentialHeader('Authorization');
    setCredentialValue('');
    setFormError('');
    setFieldErrors({});
  };

  // Real POST /api/v1/monitors/
  const createMonitorMutation = useMutation({
    mutationFn: async () => {
      const parsedCodes = parseStatusCodes(expectedCodes);
      if (!parsedCodes) {
        throw new ApiError(400, 'Expected status codes must be comma-separated HTTP codes (100–599).', {
          expected_status_codes: 'Enter valid codes like 200, 204',
        });
      }

      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const jsonAssertions: JsonAssertion[] =
        defaultType === 'api' && jsonField.trim()
          ? [
              {
                field: jsonField.trim(),
                expectedValue: jsonValue.trim() || undefined,
                required: true,
              },
            ]
          : [];

      const body: Record<string, unknown> = {
        name: name.trim(),
        url: url.trim(),
        monitor_type: defaultType,
        http_method: method,
        expected_status_codes: parsedCodes,
        timeout_seconds: timeoutSeconds,
        interval_minutes: intervalMinutes,
        retry_threshold: retryThreshold,
        response_threshold_ms: responseThresholdMs,
        tags,
        json_assertions: jsonAssertions,
      };

      if (credentialValue.trim()) {
        body.credentialHeader = credentialHeader.trim() || 'Authorization';
        body.credentialValue = credentialValue.trim();
      }

      const created = await apiRequest<ApiMonitorPayload>('/api/v1/monitors/', {
        method: 'POST',
        workspaceId: activeWorkspace?.id,
        body: JSON.stringify(body),
      });
      return mapApiMonitor(created);
    },
    onSuccess: async (createdMonitor) => {
      setFormError('');
      setFieldErrors({});
      setActionError('');
      setCreateOpen(false);
      resetCreateForm();
      await queryClient.invalidateQueries({ queryKey: ['monitors'] });
      setSuccessBanner({
        message: `Monitor "${createdMonitor.name}" was saved to the workspace database.`,
        monitor: createdMonitor,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setFormError(err.detail);
        setFieldErrors(err.fieldErrors);
      } else {
        setFormError(err instanceof Error ? err.message : 'Unable to save monitor. Please verify API connectivity.');
        setFieldErrors({});
      }
    },
  });

  // Real POST /api/v1/monitors/<id>/run-check/
  const runCheckMutation = useMutation({
    mutationFn: async (monitor: Monitor) => {
      setRunningMonitorId(monitor.id);
      const res = await apiRequest<RunCheckResponse>(`/api/v1/monitors/${monitor.id}/run-check/`, {
        method: 'POST',
        workspaceId: activeWorkspace?.id,
      });
      return {
        check: mapApiCheck(res.check, monitor.name),
        monitor: mapApiMonitor(res.monitor),
      };
    },
    onSuccess: async ({ check, monitor }) => {
      setActionError('');
      setLastCheckFeedback(check);
      setSuccessBanner({
        message: `Check completed for "${monitor.name}": ${check.status.toUpperCase()} · HTTP ${
          check.httpStatus ?? 'N/A'
        } · ${check.responseTimeMs !== null ? `${check.responseTimeMs} ms` : '—'}${
          check.errorClassification ? ` · ${check.errorClassification}` : ''
        }`,
        monitor,
      });
      setSelectedMonitor((prev) => (prev && prev.id === monitor.id ? monitor : prev));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
        queryClient.invalidateQueries({
          queryKey: ['monitor-checks', activeWorkspace?.id ?? 'default', monitor.id],
        }),
      ]);
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
          ? err.message
          : 'Check execution failed.';
      setActionError(`Run Check failed: ${msg}`);
    },
    onSettled: () => {
      setRunningMonitorId(null);
    },
  });

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFieldErrors({});
    if (!isLive) {
      setFormError(
        'Preview Mode is read-only. Connect the Django backend via VITE_API_ORIGIN to save monitors to PostgreSQL and store encrypted credentials.'
      );
      return;
    }
    createMonitorMutation.mutate();
  };

  const handleRunCheck = (monitor: Monitor) => {
    setActionError('');
    setLastCheckFeedback(null);
    if (!isLive) {
      setActionError(
        'Preview Mode is read-only. Connect the Django backend to run real outbound checks and persist results.'
      );
      return;
    }
    runCheckMutation.mutate(monitor);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            {defaultType === 'website' ? 'Website Monitors' : 'REST API Monitors'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {defaultType === 'website'
              ? 'Public HTTP/HTTPS availability, DNS resolution, TLS verification, and configurable failure thresholds.'
              : 'JSON payload assertions, latency thresholds, safe custom headers, and secret-redacted previews.'}
            {activeWorkspace ? ` · Limit: ${activeWorkspace.monitorLimit} monitors` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isLive && (
            <button
              type="button"
              onClick={() => void monitorsQuery.refetch()}
              disabled={monitorsQuery.isFetching}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${monitorsQuery.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setFormError('');
              setFieldErrors({});
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-indigo-500 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            New {defaultType === 'website' ? 'Website' : 'API'} Monitor
          </button>
        </div>
      </div>

      {/* Confirmed API Success Banner */}
      {successBanner && (
        <div
          role="status"
          className="rounded-lg border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-[#22C55E]" aria-hidden="true" />
            <span className="break-words">{successBanner.message}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {successBanner.monitor && isLive && (
              <button
                type="button"
                onClick={() => handleRunCheck(successBanner.monitor!)}
                disabled={runningMonitorId === successBanner.monitor.id}
                className="inline-flex items-center gap-1.5 font-medium text-emerald-800 dark:text-emerald-200 hover:underline cursor-pointer disabled:opacity-50"
              >
                {runningMonitorId === successBanner.monitor.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Run Check
              </button>
            )}
            <button
              type="button"
              onClick={() => setSuccessBanner(null)}
              aria-label="Dismiss message"
              className="text-emerald-700 dark:text-emerald-300 hover:opacity-75 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Action Error Banner */}
      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3.5 flex items-start justify-between gap-3 text-xs text-red-800 dark:text-red-200"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-[#EF4444]" aria-hidden="true" />
            <span className="break-words">{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError('')}
            aria-label="Dismiss error"
            className="text-red-700 dark:text-red-300 hover:opacity-75 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Live API Fetch Error */}
      {isLive && monitorsQuery.isError && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-red-800 dark:text-red-200"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-[#EF4444]" aria-hidden="true" />
            <span>
              Failed to load monitors from Django API:{' '}
              {monitorsQuery.error instanceof Error ? monitorsQuery.error.message : 'Unknown error'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void monitorsQuery.refetch()}
            className="px-3 py-1.5 rounded-md border border-red-400/50 text-xs font-medium hover:bg-red-100 dark:hover:bg-red-500/20 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by name, URL, or tag..."
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800">
          {['all', 'online', 'degraded', 'offline', 'pending', 'paused'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium capitalize cursor-pointer transition-colors ${
                statusFilter === st
                  ? 'bg-white dark:bg-[#111C30] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Monitors Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 bg-slate-50/70 dark:bg-[#0D1424]/70">
            <tr>
              <th className="py-3 px-5 font-medium">Service</th>
              <th className="py-3 px-4 font-medium">Status</th>
              <th className="py-3 px-4 font-medium">Interval</th>
              <th className="py-3 px-4 font-medium text-right">HTTP</th>
              <th className="py-3 px-4 font-medium text-right">Uptime (7d)</th>
              <th className="py-3 px-4 font-medium text-right">Latency</th>
              <th className="py-3 px-4 font-medium text-right">Last Checked</th>
              <th className="py-3 px-5 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {isLive && monitorsQuery.isLoading ? (
              Array.from({ length: 3 }).map((_, idx) => (
                <tr key={idx}>
                  <td colSpan={8} className="py-4 px-5">
                    <div className="h-4 w-full max-w-md rounded bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
                  </td>
                </tr>
              ))
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 px-5 text-center text-slate-500">
                  {allMonitors.length === 0 && isLive
                    ? `No ${defaultType === 'website' ? 'website' : 'API'} monitors saved yet. Click "New ${
                        defaultType === 'website' ? 'Website' : 'API'
                      } Monitor" to add one.`
                    : 'No monitors match the current filters.'}
                </td>
              </tr>
            ) : (
              filtered.map((mon) => {
                const isRunning = runningMonitorId === mon.id;
                return (
                  <tr
                    key={mon.id}
                    onClick={() => {
                      setLastCheckFeedback(null);
                      setSelectedMonitor(mon);
                    }}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                  >
                    <td className="py-3.5 px-5">
                      <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <span>{mon.name}</span>
                        {mon.hasCredential && (
                          <Lock className="w-3 h-3 text-slate-400" aria-label="Encrypted credential attached" />
                        )}
                      </div>
                      <div className="font-mono-tabular text-[11px] text-slate-500 mt-0.5">
                        {mon.method} · {mon.url}
                      </div>
                      {mon.tags.length > 0 && (
                        <div className="text-[11px] text-slate-400 mt-0.5">{mon.tags.join(' · ')}</div>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <MonitorStatusText status={mon.status} />
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-slate-600 dark:text-slate-300">
                      {mon.intervalMinutes}m
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-700 dark:text-slate-200">
                      {mon.lastStatusCode ?? '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-700 dark:text-slate-200">
                      {mon.uptime7d !== null ? `${mon.uptime7d.toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-700 dark:text-slate-200">
                      {mon.avgResponseMs !== null ? `${mon.avgResponseMs} ms` : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-500 whitespace-nowrap">
                      {formatISTShort(mon.lastCheckedAt)}
                    </td>
                    <td
                      className="py-3.5 px-5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={!isLive || isRunning}
                        title={
                          isLive
                            ? 'Execute a real HTTP check via Django'
                            : 'Connect Django backend to run real checks'
                        }
                        onClick={() => handleRunCheck(mon)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        {isRunning ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                            Checking
                          </>
                        ) : (
                          <>
                            <Play className="w-3 h-3" aria-hidden="true" />
                            Run Check
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Monitor Inspector Drawer */}
      {selectedMonitor && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/60"
          onClick={() => setSelectedMonitor(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-lg bg-white dark:bg-[#0D1424] border-l border-slate-200 dark:border-slate-800 h-full overflow-y-auto p-6 space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white truncate">
                  {selectedMonitor.name}
                </h3>
                <p className="text-xs font-mono-tabular text-slate-500 mt-1 break-all">
                  {selectedMonitor.method} {selectedMonitor.url}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMonitor(null)}
                aria-label="Close inspector"
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={!isLive || runningMonitorId === selectedMonitor.id}
                onClick={() => handleRunCheck(selectedMonitor)}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-indigo-500 text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {runningMonitorId === selectedMonitor.id ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    Running real check...
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    Run Check Now
                  </>
                )}
              </button>
              {!isLive && (
                <span className="text-[11px] text-amber-700 dark:text-amber-300">
                  Requires live Django API
                </span>
              )}
            </div>

            {lastCheckFeedback && lastCheckFeedback.monitorId === selectedMonitor.id && (
              <div className="rounded-lg border border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 p-3 text-xs text-indigo-900 dark:text-indigo-200 space-y-1">
                <p className="font-medium">Latest check persisted</p>
                <p className="font-mono-tabular">
                  Status: {lastCheckFeedback.status} · HTTP {lastCheckFeedback.httpStatus ?? 'N/A'} ·{' '}
                  {lastCheckFeedback.responseTimeMs !== null ? `${lastCheckFeedback.responseTimeMs} ms` : '—'}
                </p>
                {lastCheckFeedback.errorClassification && (
                  <p className="text-red-700 dark:text-red-300">{lastCheckFeedback.errorClassification}</p>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-4 border-y border-slate-200 dark:border-slate-800 py-4 text-xs">
              <div>
                <p className="text-slate-500">Status</p>
                <div className="mt-1">
                  <MonitorStatusText status={selectedMonitor.status} />
                </div>
              </div>
              <div>
                <p className="text-slate-500">Last HTTP status</p>
                <p className="mt-1 font-mono-tabular text-slate-900 dark:text-white">
                  {selectedMonitor.lastStatusCode ?? 'Not checked yet'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Expected HTTP codes</p>
                <p className="mt-1 font-mono-tabular text-slate-900 dark:text-white">
                  {selectedMonitor.expectedStatusCodes.join(', ')}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Monitoring coverage (7d)</p>
                <p className="mt-1 font-mono-tabular text-slate-900 dark:text-white">
                  {selectedMonitor.coveragePercent.toFixed(1)}%
                </p>
              </div>
              <div>
                <p className="text-slate-500">Retry / Recovery threshold</p>
                <p className="mt-1 font-mono-tabular text-slate-900 dark:text-white">
                  {selectedMonitor.retryThreshold} fails / {selectedMonitor.recoveryThreshold} ok
                </p>
              </div>
              <div>
                <p className="text-slate-500">Timeout</p>
                <p className="mt-1 font-mono-tabular text-slate-900 dark:text-white">
                  {selectedMonitor.timeoutSeconds}s
                </p>
              </div>
            </div>

            {selectedMonitor.lastErrorClass && (
              <div className="rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
                <p className="font-medium">Last error classification</p>
                <p className="mt-1">{selectedMonitor.lastErrorClass}</p>
              </div>
            )}

            {isLive && (
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                  Persisted Check History
                </h4>
                {checksQuery.isLoading ? (
                  <p className="text-xs text-slate-500">Loading check history...</p>
                ) : checksQuery.isError ? (
                  <p className="text-xs text-red-600 dark:text-red-400">
                    Unable to load checks:{' '}
                    {checksQuery.error instanceof Error ? checksQuery.error.message : 'Request failed'}
                  </p>
                ) : (checksQuery.data ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No checks recorded yet. Click &quot;Run Check Now&quot; to record the first real check.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800 max-h-64 overflow-y-auto">
                    {(checksQuery.data ?? []).map((chk) => (
                      <div key={chk.id} className="py-2.5 flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <MonitorStatusText status={chk.status} />
                            <span className="font-mono-tabular text-slate-600 dark:text-slate-300">
                              HTTP {chk.httpStatus ?? '—'}
                            </span>
                            <span className="font-mono-tabular text-slate-500">
                              {chk.responseTimeMs !== null ? `${chk.responseTimeMs} ms` : '—'}
                            </span>
                          </div>
                          {chk.errorClassification && (
                            <p className="text-red-600 dark:text-red-400 mt-0.5 truncate">
                              {chk.errorClassification}
                            </p>
                          )}
                        </div>
                        <span className="font-mono-tabular text-slate-400 whitespace-nowrap shrink-0">
                          {formatISTShort(chk.checkedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {selectedMonitor.jsonAssertions.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">JSON Assertions</h4>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
                  {selectedMonitor.jsonAssertions.map((a, i) => (
                    <div key={i} className="py-2 flex items-center justify-between text-xs">
                      <span className="font-mono-tabular text-slate-800 dark:text-slate-200">{a.field}</span>
                      <span className="font-mono-tabular text-slate-500">
                        {a.expectedValue ? `== "${a.expectedValue}"` : 'required'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selectedMonitor.lastJsonPreview && (
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
                  Response JSON Preview (secrets redacted)
                </h4>
                <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D17] p-3 text-[11px] font-mono-tabular text-slate-800 dark:text-slate-200 overflow-x-auto">
                  {redactSecretsInText(selectedMonitor.lastJsonPreview)}
                </pre>
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              Outbound checks enforce strict public IPv4/IPv6 validation, redirect re-validation, TLS verification, and never execute user scripts.
            </p>
          </div>
        </div>
      )}

      {/* Create Monitor Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
          onClick={() => {
            if (!createMonitorMutation.isPending) setCreateOpen(false);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] max-h-[90vh] overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Create {defaultType === 'website' ? 'Website' : 'API'} Monitor
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                disabled={createMonitorMutation.isPending}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!isLive && (
              <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                Preview Mode: Django API is unreachable. Saving monitors and credential management are disabled until connected via <span className="font-mono-tabular">VITE_API_ORIGIN</span>.
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 flex items-start gap-2 text-xs text-red-800 dark:text-red-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-[#EF4444]" aria-hidden="true" />
                <span className="break-words">{formError}</span>
              </div>
            )}

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Monitor name
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Production API Health"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  {fieldErrors.name && (
                    <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.name}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    HTTP method
                  </label>
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value as HttpMethod)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="GET">GET</option>
                    <option value="HEAD">HEAD</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Public URL (http / https)
                </label>
                <input
                  required
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://api.yourdomain.com/health"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                {fieldErrors.url ? (
                  <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.url}</p>
                ) : (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Localhost, private IPs, link-local, and cloud metadata addresses are blocked server-side.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Interval
                  </label>
                  <select
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(Number(e.target.value) as CheckIntervalMinutes)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {[5, 10, 15, 30, 60].map((m) => (
                      <option key={m} value={m}>
                        {m} min
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Timeout (s)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={30}
                    value={timeoutSeconds}
                    onChange={(e) => setTimeoutSeconds(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Retry fails
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={retryThreshold}
                    onChange={(e) => setRetryThreshold(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Slow (ms)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={30000}
                    step={50}
                    value={responseThresholdMs}
                    onChange={(e) => setResponseThresholdMs(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Expected status codes
                  </label>
                  <input
                    value={expectedCodes}
                    onChange={(e) => setExpectedCodes(e.target.value)}
                    placeholder="200, 204"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  {fieldErrors.expected_status_codes && (
                    <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                      {fieldErrors.expected_status_codes}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Tags (comma separated)
                  </label>
                  <input
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="production, billing"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {defaultType === 'api' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Required JSON field
                      </label>
                      <input
                        value={jsonField}
                        onChange={(e) => setJsonField(e.target.value)}
                        placeholder="status"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Expected value (optional)
                      </label>
                      <input
                        value={jsonValue}
                        onChange={(e) => setJsonValue(e.target.value)}
                        placeholder="healthy"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  {isLive && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Credential header (optional)
                        </label>
                        <input
                          value={credentialHeader}
                          onChange={(e) => setCredentialHeader(e.target.value)}
                          placeholder="Authorization"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Credential value (encrypted at rest)
                        </label>
                        <input
                          type="password"
                          autoComplete="off"
                          value={credentialValue}
                          onChange={(e) => setCredentialValue(e.target.value)}
                          placeholder="Bearer ..."
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  disabled={createMonitorMutation.isPending}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!isLive || createMonitorMutation.isPending}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {createMonitorMutation.isPending ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      Saving...
                    </>
                  ) : (
                    'Save Monitor'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
