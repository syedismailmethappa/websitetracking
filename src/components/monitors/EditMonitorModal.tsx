import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, AlertTriangle, Loader2, Lock, X } from 'lucide-react';
import type { CheckIntervalMinutes, HttpMethod, Monitor } from '../../types';
import {
  VALID_INTERVALS,
  buildMonitorPatchPayload,
  validateMonitorForm,
} from '../../lib/monitors';

interface EditMonitorModalProps {
  monitor: Monitor | null;
  isLive: boolean;
  isSaving: boolean;
  serverError: string;
  serverFieldErrors: Record<string, string>;
  onClose: () => void;
  onSave: (monitor: Monitor, payload: Record<string, unknown>, urlChanged: boolean) => void;
}

export function EditMonitorModal({
  monitor,
  isLive,
  isSaving,
  serverError,
  serverFieldErrors,
  onClose,
  onSave,
}: EditMonitorModalProps) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [method, setMethod] = useState<HttpMethod>('GET');
  const [intervalMinutes, setIntervalMinutes] = useState<CheckIntervalMinutes>(5);
  const [timeoutSeconds, setTimeoutSeconds] = useState(10);
  const [expectedCodesInput, setExpectedCodesInput] = useState('200');
  const [responseThresholdMs, setResponseThresholdMs] = useState(1000);
  const [retryThreshold, setRetryThreshold] = useState(2);
  const [tagsInput, setTagsInput] = useState('');
  const [credentialHeader, setCredentialHeader] = useState('Authorization');
  const [credentialValue, setCredentialValue] = useState('');
  const [localError, setLocalError] = useState('');
  const [localFieldErrors, setLocalFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!monitor) return;
    setName(monitor.name);
    setUrl(monitor.url);
    setMethod(monitor.method);
    setIntervalMinutes(monitor.intervalMinutes);
    setTimeoutSeconds(monitor.timeoutSeconds);
    setExpectedCodesInput(monitor.expectedStatusCodes.join(', '));
    setResponseThresholdMs(monitor.responseThresholdMs);
    setRetryThreshold(monitor.retryThreshold);
    setTagsInput(monitor.tags.join(', '));
    setCredentialHeader('Authorization');
    setCredentialValue('');
    setLocalError('');
    setLocalFieldErrors({});
  }, [monitor]);

  useEffect(() => {
    if (!monitor) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [monitor, isSaving, onClose]);

  if (!monitor) return null;

  const trimmedUrl = url.trim();
  const urlChanged = trimmedUrl !== '' && trimmedUrl !== monitor.url;
  const fieldErrors = { ...localFieldErrors, ...serverFieldErrors };
  const combinedError = localError || serverError;

  let originChanged = false;
  if (urlChanged) {
    try {
      originChanged = new URL(trimmedUrl).origin.toLowerCase() !== new URL(monitor.url).origin.toLowerCase();
    } catch {
      originChanged = false;
    }
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setLocalFieldErrors({});

    if (!isLive) {
      setLocalError('Preview Mode is read-only. Connect the Django backend to save monitor changes.');
      return;
    }

    const values = {
      name,
      url,
      method,
      intervalMinutes,
      timeoutSeconds: Number(timeoutSeconds),
      expectedCodesInput,
      responseThresholdMs: Number(responseThresholdMs),
      retryThreshold: Number(retryThreshold),
      tagsInput,
      credentialHeader,
      credentialValue,
    };

    const validation = validateMonitorForm(values);
    if (!validation.ok) {
      setLocalFieldErrors(validation.errors);
      setLocalError('Please fix the highlighted fields before saving.');
      return;
    }

    const { payload, urlChanged: didChangeUrl } = buildMonitorPatchPayload(monitor, values);
    if (Object.keys(payload).length === 0) {
      onClose();
      return;
    }

    onSave(monitor, payload, didChangeUrl);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
      onClick={() => {
        if (!isSaving) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-monitor-title"
    >
      <div
        className="w-full max-w-xl rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] max-h-[90vh] overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="min-w-0">
            <h3 id="edit-monitor-title" className="text-base font-semibold text-[#10241D] dark:text-[#F8FAFC]">
              Edit {monitor.type === 'website' ? 'Website' : 'API'} Monitor
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Changes are saved directly to PostgreSQL via Django and audited.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close edit modal"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {combinedError && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 flex items-start gap-2 text-xs text-red-800 dark:text-red-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-[#EF4444]" aria-hidden="true" />
            <span className="break-words">{combinedError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="edit-monitor-name"
                className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1"
              >
                Monitor name
              </label>
              <input
                id="edit-monitor-name"
                required
                maxLength={140}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
              />
              {fieldErrors.name && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.name}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="edit-monitor-method"
                className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1"
              >
                HTTP method
              </label>
              <select
                id="edit-monitor-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as HttpMethod)}
                className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
              >
                <option value="GET">GET</option>
                <option value="HEAD">HEAD</option>
              </select>
              {fieldErrors.http_method && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.http_method}</p>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="edit-monitor-url"
              className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1"
            >
              {monitor.type === 'website' ? 'Website URL (http / https)' : 'API URL (http / https)'}
            </label>
            <input
              id="edit-monitor-url"
              required
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
            />
            {fieldErrors.url ? (
              <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.url}</p>
            ) : (
              <p className="mt-1 text-[11px] text-slate-500">
                SSRF protection blocks localhost, private IPs, link-local, and cloud metadata endpoints.
              </p>
            )}

            {urlChanged && (
              <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 flex items-start gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-medium">Changing target URL starts a new monitoring baseline</p>
                  <p>
                    All historical checks and incidents are preserved, the configuration change is recorded, and current uptime metrics reset to measure only the new URL.
                  </p>
                  {originChanged && monitor.hasCredential && !credentialValue.trim() && (
                    <p className="font-medium">
                      The target origin changed: your stored authentication credential will stay pinned to the old origin and will not be sent to the new host unless you replace it below.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <label
                htmlFor="edit-monitor-interval"
                className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1"
              >
                Check interval
              </label>
              <select
                id="edit-monitor-interval"
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Number(e.target.value) as CheckIntervalMinutes)}
                className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
              >
                {VALID_INTERVALS.map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
              </select>
              {fieldErrors.interval_minutes && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.interval_minutes}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="edit-monitor-timeout"
                className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1"
              >
                Timeout (s)
              </label>
              <input
                id="edit-monitor-timeout"
                type="number"
                min={2}
                max={30}
                value={timeoutSeconds}
                onChange={(e) => setTimeoutSeconds(Number(e.target.value))}
                className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
              />
              {fieldErrors.timeout_seconds && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.timeout_seconds}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="edit-monitor-retry"
                className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1"
              >
                Retry threshold
              </label>
              <input
                id="edit-monitor-retry"
                type="number"
                min={1}
                max={5}
                value={retryThreshold}
                onChange={(e) => setRetryThreshold(Number(e.target.value))}
                className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
              />
              {fieldErrors.retry_threshold && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.retry_threshold}</p>
              )}
            </div>

            <div>
              <label
                htmlFor="edit-monitor-slow"
                className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1"
              >
                Slow threshold (ms)
              </label>
              <input
                id="edit-monitor-slow"
                type="number"
                min={100}
                max={30000}
                step={50}
                value={responseThresholdMs}
                onChange={(e) => setResponseThresholdMs(Number(e.target.value))}
                className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
              />
              {fieldErrors.response_threshold_ms && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                  {fieldErrors.response_threshold_ms}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="edit-monitor-codes"
                className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1"
              >
                Expected HTTP status codes
              </label>
              <input
                id="edit-monitor-codes"
                value={expectedCodesInput}
                onChange={(e) => setExpectedCodesInput(e.target.value)}
                placeholder="200, 204"
                className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
              />
              {fieldErrors.expected_status_codes && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                  {fieldErrors.expected_status_codes}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="edit-monitor-tags"
                className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1"
              >
                Tags (comma separated)
              </label>
              <input
                id="edit-monitor-tags"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="production, billing"
                className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
              />
              {fieldErrors.tags && (
                <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">{fieldErrors.tags}</p>
              )}
            </div>
          </div>

          {monitor.type === 'api' && isLive && (
            <div className="pt-3 border-t border-[#DDE7E3] dark:border-[#1D2B35] space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#10241D] dark:text-[#CBD5E1]">
                <Lock className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                <span>
                  {monitor.hasCredential
                    ? 'Rotate stored credential (optional — existing secret is never shown)'
                    : 'Attach encrypted credential (optional)'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="edit-monitor-cred-header"
                    className="block text-[11px] text-slate-500 mb-1"
                  >
                    Header name
                  </label>
                  <input
                    id="edit-monitor-cred-header"
                    value={credentialHeader}
                    onChange={(e) => setCredentialHeader(e.target.value)}
                    placeholder="Authorization"
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-monitor-cred-value"
                    className="block text-[11px] text-slate-500 mb-1"
                  >
                    New value (leave blank to keep existing)
                  </label>
                  <input
                    id="edit-monitor-cred-value"
                    type="password"
                    autoComplete="new-password"
                    value={credentialValue}
                    onChange={(e) => setCredentialValue(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#DDE7E3] dark:border-[#1D2B35]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isLive || isSaving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Saving...
                </>
              ) : urlChanged ? (
                'Save & Start New Baseline'
              ) : (
                'Save Changes'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
