import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  History,
  Loader2,
  Pause,
  Pencil,
  Play,
  Settings2,
  X,
} from 'lucide-react';
import type { Monitor, MonitorCheck, MonitorConfigEvent } from '../../types';
import { MonitorStatusText } from '../common/StatusText';
import { formatISTShort, redactSecretsInText } from '../../lib/utils';
import { formatConfigEventLabel, isMonitorPaused } from '../../lib/monitors';

interface MonitorHistoryDrawerProps {
  monitor: Monitor | null;
  isLive: boolean;
  canWrite: boolean;
  isRunning: boolean;
  isTogglingPause: boolean;
  lastCheckFeedback: MonitorCheck | null;
  checks: MonitorCheck[];
  checksLoading: boolean;
  checksError: string | null;
  configEvents: MonitorConfigEvent[];
  configLoading: boolean;
  configError: string | null;
  onClose: () => void;
  onRunCheck: (monitor: Monitor) => void;
  onEdit: (monitor: Monitor) => void;
  onTogglePause: (monitor: Monitor) => void;
}

export function MonitorHistoryDrawer({
  monitor,
  isLive,
  canWrite,
  isRunning,
  isTogglingPause,
  lastCheckFeedback,
  checks,
  checksLoading,
  checksError,
  configEvents,
  configLoading,
  configError,
  onClose,
  onRunCheck,
  onEdit,
  onTogglePause,
}: MonitorHistoryDrawerProps) {
  const [activeTab, setActiveTab] = useState<'checks' | 'config'>('checks');

  useEffect(() => {
    if (monitor) setActiveTab('checks');
  }, [monitor?.id]);

  useEffect(() => {
    if (!monitor) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [monitor, onClose]);

  if (!monitor) return null;

  const paused = isMonitorPaused(monitor);
  const mutationsDisabled = !isLive || !canWrite;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/60"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${monitor.name} details and history`}
    >
      <div
        className="w-full max-w-xl bg-white dark:bg-[#0B1218] border-l border-[#DDE7E3] dark:border-[#1D2B35] h-full overflow-y-auto p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC] truncate">
              {monitor.name}
            </h3>
            <p className="text-xs font-mono-tabular text-slate-500 mt-1 break-all">
              {monitor.method} {monitor.url}
            </p>
            {monitor.tags.length > 0 && (
              <p className="text-[11px] text-slate-400 mt-1">{monitor.tags.join(' · ')}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={mutationsDisabled || isRunning}
            onClick={() => onRunCheck(monitor)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isRunning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Running...
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Run Check
              </>
            )}
          </button>
          <button
            type="button"
            disabled={mutationsDisabled}
            onClick={() => onEdit(monitor)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
            Edit
          </button>
          <button
            type="button"
            disabled={mutationsDisabled || isTogglingPause}
            onClick={() => onTogglePause(monitor)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isTogglingPause ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : paused ? (
              <Play className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
            ) : (
              <Pause className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
            )}
            {paused ? 'Resume' : 'Pause'}
          </button>
        </div>

        {monitor.baselineStartedAt && (
          <div className="rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 p-3 text-xs text-[#047857] dark:text-[#A7F3D0]">
            <p className="font-medium">
              Monitoring baseline restarted {formatISTShort(monitor.baselineStartedAt)}
            </p>
            <p className="text-[11px] opacity-90 mt-0.5">
              Current uptime reflects only checks recorded since this URL change.{' '}
              {monitor.historicalChecksCount
                ? `${monitor.historicalChecksCount} prior check${monitor.historicalChecksCount === 1 ? '' : 's'} remain preserved below.`
                : 'Historical records remain preserved.'}
            </p>
          </div>
        )}

        {monitor.credentialOriginMismatch && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span>
              Stored credential is pinned to a previous origin and is not being sent to the current host. Open Edit Monitor to rotate it if needed.
            </span>
          </div>
        )}

        {lastCheckFeedback && lastCheckFeedback.monitorId === monitor.id && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 p-3 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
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

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 border-y border-[#DDE7E3] dark:border-[#1D2B35] py-4 text-xs">
          <div>
            <p className="text-slate-500">Status</p>
            <div className="mt-1">
              <MonitorStatusText status={monitor.status} />
            </div>
          </div>
          <div>
            <p className="text-slate-500">Last HTTP status</p>
            <p className="mt-1 font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
              {monitor.lastStatusCode ?? 'Not checked yet'}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Expected codes</p>
            <p className="mt-1 font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
              {monitor.expectedStatusCodes.join(', ')}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Coverage (7d)</p>
            <p className="mt-1 font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
              {monitor.coveragePercent.toFixed(1)}%
            </p>
          </div>
          <div>
            <p className="text-slate-500">Slow / Retry</p>
            <p className="mt-1 font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
              {monitor.responseThresholdMs}ms / {monitor.retryThreshold} fails
            </p>
          </div>
          <div>
            <p className="text-slate-500">Interval / Timeout</p>
            <p className="mt-1 font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
              {monitor.intervalMinutes}m / {monitor.timeoutSeconds}s
            </p>
          </div>
        </div>

        {monitor.lastErrorClass && (
          <div className="rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
            <p className="font-medium">Last error classification</p>
            <p className="mt-1">{monitor.lastErrorClass}</p>
          </div>
        )}

        {/* History Tabs */}
        <div className="space-y-3">
          <div className="flex items-center gap-4 border-b border-[#DDE7E3] dark:border-[#1D2B35] text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('checks')}
              className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 font-medium transition-colors cursor-pointer ${
                activeTab === 'checks'
                  ? 'border-[#10B981] text-[#10241D] dark:text-[#F8FAFC]'
                  : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
              }`}
            >
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              Check History
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('config')}
              className={`inline-flex items-center gap-1.5 pb-2.5 border-b-2 font-medium transition-colors cursor-pointer ${
                activeTab === 'config'
                  ? 'border-[#10B981] text-[#10241D] dark:text-[#F8FAFC]'
                  : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
              Config Changes
            </button>
          </div>

          {activeTab === 'checks' ? (
            !isLive ? (
              <p className="text-xs text-slate-500">
                Connect the Django backend to view persisted check history records.
              </p>
            ) : checksLoading ? (
              <p className="text-xs text-slate-500">Loading persisted check history...</p>
            ) : checksError ? (
              <p className="text-xs text-red-600 dark:text-red-400">
                Unable to load checks: {checksError}
              </p>
            ) : checks.length === 0 ? (
              <p className="text-xs text-slate-500">
                No checks recorded yet. Click &quot;Run Check&quot; to record the first real check.
              </p>
            ) : (
              <div className="divide-y divide-[#DDE7E3] dark:divide-[#1D2B35] border-y border-[#DDE7E3] dark:border-[#1D2B35] max-h-80 overflow-y-auto">
                {checks.map((chk) => (
                  <div key={chk.id} className="py-2.5 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        <MonitorStatusText status={chk.status} />
                        <span className="font-mono-tabular text-[#10241D] dark:text-[#E2E8F0]">
                          HTTP {chk.httpStatus ?? '—'}
                        </span>
                        <span className="font-mono-tabular text-slate-500">
                          {chk.responseTimeMs !== null ? `${chk.responseTimeMs} ms` : '—'}
                        </span>
                        {chk.isPreBaseline && (
                          <span className="text-[10px] text-amber-700 dark:text-amber-300 font-medium">
                            Pre-baseline
                          </span>
                        )}
                      </div>
                      <span className="font-mono-tabular text-slate-400 whitespace-nowrap shrink-0">
                        {formatISTShort(chk.checkedAt)}
                      </span>
                    </div>
                    {chk.targetUrlSnapshot && (
                      <p className="font-mono-tabular text-[10px] text-slate-400 break-all">
                        {chk.targetUrlSnapshot}
                      </p>
                    )}
                    {chk.errorClassification && (
                      <p className="text-red-600 dark:text-red-400">{chk.errorClassification}</p>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : !isLive ? (
            <p className="text-xs text-slate-500">
              Connect the Django backend to view audited configuration history.
            </p>
          ) : configLoading ? (
            <p className="text-xs text-slate-500">Loading configuration changes...</p>
          ) : configError ? (
            <p className="text-xs text-red-600 dark:text-red-400">
              Unable to load configuration history: {configError}
            </p>
          ) : configEvents.length === 0 ? (
            <p className="text-xs text-slate-500">No configuration change events recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#DDE7E3] dark:divide-[#1D2B35] border-y border-[#DDE7E3] dark:border-[#1D2B35] max-h-80 overflow-y-auto">
              {configEvents.map((ev) => {
                const formatted = formatConfigEventLabel(ev);
                return (
                  <div key={ev.id} className="py-2.5 space-y-0.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-800 dark:text-slate-100">
                        {formatted.title}
                      </span>
                      <span className="font-mono-tabular text-slate-400 whitespace-nowrap shrink-0">
                        {formatISTShort(ev.createdAt)}
                      </span>
                    </div>
                    {formatted.detail && (
                      <p className="text-[#52645D] dark:text-[#94A3B8] break-all">{formatted.detail}</p>
                    )}
                    <p className="text-[10px] text-slate-400">By {ev.actorEmail}</p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {monitor.jsonAssertions.length > 0 && (
          <div>
            <h4 className="text-xs font-semibold text-[#10241D] dark:text-[#F8FAFC] mb-2">JSON Assertions</h4>
            <div className="divide-y divide-[#DDE7E3] dark:divide-[#1D2B35] border-y border-[#DDE7E3] dark:border-[#1D2B35]">
              {monitor.jsonAssertions.map((a, i) => (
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

        {monitor.lastJsonPreview && (
          <div>
            <h4 className="text-xs font-semibold text-[#10241D] dark:text-[#F8FAFC] mb-2">
              Response JSON Preview (secrets redacted)
            </h4>
            <pre className="rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#080D12] p-3 text-[11px] font-mono-tabular text-slate-800 dark:text-slate-200 overflow-x-auto">
              {redactSecretsInText(monitor.lastJsonPreview)}
            </pre>
          </div>
        )}

        <p className="text-[11px] text-slate-500">
          Outbound checks enforce strict public IPv4/IPv6 validation, redirect re-validation, TLS verification, and never execute user scripts.
        </p>
      </div>
    </div>
  );
}
