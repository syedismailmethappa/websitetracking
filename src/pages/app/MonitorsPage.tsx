import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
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
import {
  deleteMonitor,
  fetchMonitorChecks,
  fetchMonitorConfigHistory,
  isMonitorPaused,
  isViewerRole,
  mapApiCheck,
  mapApiMonitor,
  parseStatusCodes,
  parseTagsInput,
  pauseMonitor,
  resumeMonitor,
  updateMonitor,
  type ApiMonitorPayload,
  type RunCheckResponse,
} from '../../lib/monitors';
import type {
  CheckIntervalMinutes,
  HttpMethod,
  JsonAssertion,
  Monitor,
  MonitorCheck,
  MonitorType,
} from '../../types';
import { MonitorStatusText } from '../../components/common/StatusText';
import { MonitorActionMenu } from '../../components/monitors/MonitorActionMenu';
import { EditMonitorModal } from '../../components/monitors/EditMonitorModal';
import { DeleteMonitorModal } from '../../components/monitors/DeleteMonitorModal';
import { MonitorHistoryDrawer } from '../../components/monitors/MonitorHistoryDrawer';
import { formatISTShort } from '../../lib/utils';

export function MonitorsPage({ defaultType }: { defaultType: MonitorType }) {
  const { mode, activeWorkspace, isAuthenticated, checkingHealth } = useAuth();
  const queryClient = useQueryClient();
  const isLive = mode === 'live';
  const canWrite = !isViewerRole(activeWorkspace?.role);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedMonitor, setSelectedMonitor] = useState<Monitor | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // Action modal state
  const [editingMonitor, setEditingMonitor] = useState<Monitor | null>(null);
  const [editError, setEditError] = useState('');
  const [editFieldErrors, setEditFieldErrors] = useState<Record<string, string>>({});
  const [deletingMonitor, setDeletingMonitor] = useState<Monitor | null>(null);
  const [deleteError, setDeleteError] = useState('');

  // Page-level feedback banners
  const [successBanner, setSuccessBanner] = useState<{
    message: string;
    monitor?: Monitor;
  } | null>(null);
  const [actionError, setActionError] = useState<string>('');
  const [lastCheckFeedback, setLastCheckFeedback] = useState<MonitorCheck | null>(null);
  const [runningMonitorId, setRunningMonitorId] = useState<string | null>(null);
  const [togglingPauseId, setTogglingPauseId] = useState<string | null>(null);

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

  // Fetch real persisted checks for inspected monitor
  const checksQuery = useQuery({
    queryKey: ['monitor-checks', activeWorkspace?.id ?? 'default', selectedMonitor?.id ?? 'none'],
    enabled: isLive && isAuthenticated && !checkingHealth && Boolean(selectedMonitor?.id),
    retry: (failureCount, err) =>
      !(err instanceof ApiError && (err.status === 401 || err.status === 403)) && failureCount < 1,
    queryFn: () =>
      fetchMonitorChecks(selectedMonitor!.id, selectedMonitor!.name, activeWorkspace?.id, 50),
  });

  // Fetch real audited config history for inspected monitor
  const configHistoryQuery = useQuery({
    queryKey: ['monitor-config-history', activeWorkspace?.id ?? 'default', selectedMonitor?.id ?? 'none'],
    enabled: isLive && isAuthenticated && !checkingHealth && Boolean(selectedMonitor?.id),
    retry: (failureCount, err) =>
      !(err instanceof ApiError && (err.status === 401 || err.status === 403)) && failureCount < 1,
    queryFn: () => fetchMonitorConfigHistory(selectedMonitor!.id, activeWorkspace?.id),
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

      const tags = parseTagsInput(tagsInput);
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

  // Real PATCH /api/v1/monitors/<id>/
  const updateMonitorMutation = useMutation({
    mutationFn: async ({
      monitor,
      payload,
      urlChanged,
    }: {
      monitor: Monitor;
      payload: Record<string, unknown>;
      urlChanged: boolean;
    }) => {
      const updated = await updateMonitor(monitor.id, payload, activeWorkspace?.id);
      return { updated, urlChanged };
    },
    onSuccess: async ({ updated, urlChanged }) => {
      setEditError('');
      setEditFieldErrors({});
      setActionError('');
      setEditingMonitor(null);
      setSelectedMonitor((prev) => (prev && prev.id === updated.id ? updated : prev));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
        queryClient.invalidateQueries({
          queryKey: ['monitor-checks', activeWorkspace?.id ?? 'default', updated.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ['monitor-config-history', activeWorkspace?.id ?? 'default', updated.id],
        }),
        queryClient.invalidateQueries({ queryKey: ['analytics'] }),
      ]);
      setSuccessBanner({
        message: urlChanged
          ? `Monitor "${updated.name}" updated. Historical records were preserved and a new monitoring baseline started for the new URL.`
          : `Monitor "${updated.name}" configuration saved.`,
        monitor: isMonitorPaused(updated) ? undefined : updated,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setEditError(err.detail);
        setEditFieldErrors(err.fieldErrors);
      } else {
        setEditError(err instanceof Error ? err.message : 'Unable to update monitor.');
        setEditFieldErrors({});
      }
    },
  });

  // Real POST /api/v1/monitors/<id>/pause/ or /resume/
  const togglePauseMutation = useMutation({
    mutationFn: async (monitor: Monitor) => {
      setTogglingPauseId(monitor.id);
      const wasPaused = isMonitorPaused(monitor);
      const updated = wasPaused
        ? await resumeMonitor(monitor.id, activeWorkspace?.id)
        : await pauseMonitor(monitor.id, activeWorkspace?.id);
      return { updated, wasPaused };
    },
    onSuccess: async ({ updated, wasPaused }) => {
      setActionError('');
      setSelectedMonitor((prev) => (prev && prev.id === updated.id ? updated : prev));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
        queryClient.invalidateQueries({
          queryKey: ['monitor-config-history', activeWorkspace?.id ?? 'default', updated.id],
        }),
      ]);
      setSuccessBanner({
        message: wasPaused
          ? `Monitor "${updated.name}" resumed. Scheduled checks are active again.`
          : `Monitor "${updated.name}" paused. Scheduled checks are suspended and history is preserved.`,
        monitor: wasPaused ? updated : undefined,
      });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
          ? err.message
          : 'Unable to change monitor state.';
      setActionError(`Pause/Resume failed: ${msg}`);
    },
    onSettled: () => {
      setTogglingPauseId(null);
    },
  });

  // Real DELETE /api/v1/monitors/<id>/
  const deleteMonitorMutation = useMutation({
    mutationFn: async (monitor: Monitor) => {
      await deleteMonitor(monitor.id, activeWorkspace?.id);
      return monitor;
    },
    onSuccess: async (removed) => {
      setDeleteError('');
      setActionError('');
      setDeletingMonitor(null);
      setSelectedMonitor((prev) => (prev && prev.id === removed.id ? null : prev));
      setSuccessBanner((prev) => (prev?.monitor?.id === removed.id ? null : prev));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics'] }),
        queryClient.invalidateQueries({ queryKey: ['status-pages'] }),
      ]);
      setSuccessBanner({
        message: `Monitor "${removed.name}" was deleted from the workspace database.`,
      });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
          ? err.message
          : 'Unable to delete monitor.';
      setDeleteError(msg);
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
        }${isMonitorPaused(monitor) ? ' (monitor remains paused)' : ''}`,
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
    if (!canWrite) {
      setFormError('Viewer role cannot create monitors.');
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
    if (!canWrite) {
      setActionError('Viewer role cannot run manual checks.');
      return;
    }
    runCheckMutation.mutate(monitor);
  };

  const handleOpenEdit = (monitor: Monitor) => {
    setEditError('');
    setEditFieldErrors({});
    setEditingMonitor(monitor);
  };

  const handleTogglePause = (monitor: Monitor) => {
    setActionError('');
    if (!isLive) {
      setActionError('Preview Mode is read-only. Connect the Django backend to pause or resume monitors.');
      return;
    }
    if (!canWrite) {
      setActionError('Viewer role cannot pause or resume monitors.');
      return;
    }
    togglePauseMutation.mutate(monitor);
  };

  const handleOpenDelete = (monitor: Monitor) => {
    setDeleteError('');
    setDeletingMonitor(monitor);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            {defaultType === 'website' ? 'Website Monitors' : 'REST API Monitors'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {defaultType === 'website'
              ? 'Public HTTP/HTTPS availability, DNS resolution, TLS verification, and configurable failure thresholds.'
              : 'JSON payload assertions, latency thresholds, safe custom headers, and secret-redacted previews.'}
            {activeWorkspace ? ` · Limit: ${activeWorkspace.monitorLimit} monitors` : ''}
            {!canWrite ? ' · Read-only Viewer role' : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isLive && (
            <button
              type="button"
              onClick={() => void monitorsQuery.refetch()}
              disabled={monitorsQuery.isFetching}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${monitorsQuery.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
          )}
          <button
            type="button"
            disabled={isLive && !canWrite}
            title={isLive && !canWrite ? 'Viewer role cannot create monitors' : undefined}
            onClick={() => {
              setFormError('');
              setFieldErrors({});
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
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
            {successBanner.monitor && isLive && canWrite && (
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
            className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] pl-9 pr-3 py-2 text-xs text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
          />
        </div>

        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#DDE7E3]/70 dark:bg-[#17232D] overflow-x-auto">
          {['all', 'online', 'degraded', 'offline', 'pending', 'paused'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium capitalize cursor-pointer transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white dark:bg-[#111A22] text-[#10241D] dark:text-[#F8FAFC] shadow-xs'
                  : 'text-[#52645D] dark:text-[#94A3B8]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Monitors Table */}
      <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b border-[#DDE7E3] dark:border-[#1D2B35] text-slate-500 bg-[#F4F7F6] dark:bg-[#0B1218]">
            <tr>
              <th className="py-3 px-5 font-medium">Service</th>
              <th className="py-3 px-4 font-medium">Status</th>
              <th className="py-3 px-4 font-medium">Interval</th>
              <th className="py-3 px-4 font-medium text-right">HTTP</th>
              <th className="py-3 px-4 font-medium text-right">Uptime (7d)</th>
              <th className="py-3 px-4 font-medium text-right">Latency</th>
              <th className="py-3 px-4 font-medium text-right">Last Checked</th>
              <th className="py-3 px-5 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
            {isLive && monitorsQuery.isLoading ? (
              Array.from({ length: 3 }).map((_, idx) => (
                <tr key={idx}>
                  <td colSpan={8} className="py-4 px-5">
                    <div className="h-4 w-full max-w-md rounded bg-[#DDE7E3]/70 dark:bg-[#17232D] animate-pulse" />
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
              filtered.map((mon) => (
                <tr
                  key={mon.id}
                  onClick={() => {
                    setLastCheckFeedback(null);
                    setSelectedMonitor(mon);
                  }}
                  className="hover:bg-[#F4F7F6] dark:hover:bg-[#17232D]/50 cursor-pointer"
                >
                  <td className="py-3.5 px-5">
                    <div className="font-medium text-[#10241D] dark:text-[#F8FAFC] flex items-center gap-1.5">
                      <span>{mon.name}</span>
                      {mon.hasCredential && (
                        <Lock className="w-3 h-3 text-slate-400" aria-label="Encrypted credential attached" />
                      )}
                      {mon.credentialOriginMismatch && (
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-amber-500"
                          aria-label="Stored credential origin differs from current URL"
                        />
                      )}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-slate-500 mt-0.5 break-all">
                      {mon.method} · {mon.url}
                    </div>
                    {(mon.tags.length > 0 || mon.baselineStartedAt) && (
                      <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        {mon.tags.length > 0 && <span>{mon.tags.join(' · ')}</span>}
                        {mon.baselineStartedAt && (
                          <span className="text-[#047857] dark:text-[#10B981]">
                            New baseline {formatISTShort(mon.baselineStartedAt)}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    <MonitorStatusText status={mon.status} />
                  </td>
                  <td className="py-3.5 px-4 font-mono-tabular text-[#52645D] dark:text-[#94A3B8]">
                    {mon.intervalMinutes}m
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular text-[#10241D] dark:text-[#E2E8F0]">
                    {mon.lastStatusCode ?? '—'}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular text-[#10241D] dark:text-[#E2E8F0]">
                    {mon.uptime7d !== null ? `${mon.uptime7d.toFixed(2)}%` : '—'}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular text-[#10241D] dark:text-[#E2E8F0]">
                    {mon.avgResponseMs !== null ? `${mon.avgResponseMs} ms` : '—'}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-500 whitespace-nowrap">
                    {formatISTShort(mon.lastCheckedAt)}
                  </td>
                  <td
                    className="py-3.5 px-5 text-right whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <MonitorActionMenu
                      monitor={mon}
                      isLive={isLive}
                      canWrite={canWrite}
                      isRunning={runningMonitorId === mon.id}
                      isTogglingPause={togglingPauseId === mon.id}
                      onRunCheck={handleRunCheck}
                      onEdit={handleOpenEdit}
                      onTogglePause={handleTogglePause}
                      onViewHistory={(target) => {
                        setLastCheckFeedback(null);
                        setSelectedMonitor(target);
                      }}
                      onDelete={handleOpenDelete}
                    />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Monitor History & Config Audit Drawer */}
      <MonitorHistoryDrawer
        monitor={selectedMonitor}
        isLive={isLive}
        canWrite={canWrite}
        isRunning={selectedMonitor ? runningMonitorId === selectedMonitor.id : false}
        isTogglingPause={selectedMonitor ? togglingPauseId === selectedMonitor.id : false}
        lastCheckFeedback={lastCheckFeedback}
        checks={checksQuery.data ?? []}
        checksLoading={checksQuery.isLoading}
        checksError={
          checksQuery.isError
            ? checksQuery.error instanceof Error
              ? checksQuery.error.message
              : 'Request failed'
            : null
        }
        configEvents={configHistoryQuery.data ?? []}
        configLoading={configHistoryQuery.isLoading}
        configError={
          configHistoryQuery.isError
            ? configHistoryQuery.error instanceof Error
              ? configHistoryQuery.error.message
              : 'Request failed'
            : null
        }
        onClose={() => setSelectedMonitor(null)}
        onRunCheck={handleRunCheck}
        onEdit={handleOpenEdit}
        onTogglePause={handleTogglePause}
      />

      {/* Edit Monitor Modal */}
      <EditMonitorModal
        monitor={editingMonitor}
        isLive={isLive}
        isSaving={updateMonitorMutation.isPending}
        serverError={editError}
        serverFieldErrors={editFieldErrors}
        onClose={() => {
          setEditingMonitor(null);
          setEditError('');
          setEditFieldErrors({});
        }}
        onSave={(monitor, payload, urlChanged) =>
          updateMonitorMutation.mutate({ monitor, payload, urlChanged })
        }
      />

      {/* Delete Monitor Confirmation Modal */}
      <DeleteMonitorModal
        monitor={deletingMonitor}
        isDeleting={deleteMonitorMutation.isPending}
        error={deleteError}
        onClose={() => {
          setDeletingMonitor(null);
          setDeleteError('');
        }}
        onConfirm={(monitor) => deleteMonitorMutation.mutate(monitor)}
      />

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
            className="w-full max-w-xl rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] max-h-[90vh] overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-[#10241D] dark:text-[#F8FAFC]">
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
                  <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                    Monitor name
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Production API Health"
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  />
                  {fieldErrors.name && (
                    <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.name}</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                    HTTP method
                  </label>
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value as HttpMethod)}
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  >
                    <option value="GET">GET</option>
                    <option value="HEAD">HEAD</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                  Public URL (http / https)
                </label>
                <input
                  required
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://api.yourdomain.com/health"
                  className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#10B981]"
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
                  <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                    Interval
                  </label>
                  <select
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(Number(e.target.value) as CheckIntervalMinutes)}
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  >
                    {[5, 10, 15, 30, 60].map((m) => (
                      <option key={m} value={m}>
                        {m} min
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                    Timeout (s)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={30}
                    value={timeoutSeconds}
                    onChange={(e) => setTimeoutSeconds(Number(e.target.value))}
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                    Retry fails
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={retryThreshold}
                    onChange={(e) => setRetryThreshold(Number(e.target.value))}
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                    Slow (ms)
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={30000}
                    step={50}
                    value={responseThresholdMs}
                    onChange={(e) => setResponseThresholdMs(Number(e.target.value))}
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                    Expected status codes
                  </label>
                  <input
                    value={expectedCodes}
                    onChange={(e) => setExpectedCodes(e.target.value)}
                    placeholder="200, 204"
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  />
                  {fieldErrors.expected_status_codes && (
                    <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                      {fieldErrors.expected_status_codes}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                    Tags (comma separated)
                  </label>
                  <input
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="production, billing"
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  />
                </div>
              </div>

              {defaultType === 'api' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#DDE7E3] dark:border-[#1D2B35]">
                    <div>
                      <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                        Required JSON field
                      </label>
                      <input
                        value={jsonField}
                        onChange={(e) => setJsonField(e.target.value)}
                        placeholder="status"
                        className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                        Expected value (optional)
                      </label>
                      <input
                        value={jsonValue}
                        onChange={(e) => setJsonValue(e.target.value)}
                        placeholder="healthy"
                        className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                      />
                    </div>
                  </div>

                  {isLive && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#DDE7E3] dark:border-[#1D2B35]">
                      <div>
                        <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                          Credential header (optional)
                        </label>
                        <input
                          value={credentialHeader}
                          onChange={(e) => setCredentialHeader(e.target.value)}
                          placeholder="Authorization"
                          className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1">
                          Credential value (encrypted at rest)
                        </label>
                        <input
                          type="password"
                          autoComplete="off"
                          value={credentialValue}
                          onChange={(e) => setCredentialValue(e.target.value)}
                          placeholder="Bearer ..."
                          className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#10B981]"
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
                  className="px-4 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!isLive || !canWrite || createMonitorMutation.isPending}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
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
