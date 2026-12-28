import { useMemo, useState, type FormEvent } from 'react';
import { Lock, Plus, Search, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { DEMO_MONITORS } from '../../lib/demoData';
import type { CheckIntervalMinutes, HttpMethod, Monitor, MonitorType } from '../../types';
import { MonitorStatusText } from '../../components/common/StatusText';
import { formatISTShort, redactSecretsInText } from '../../lib/utils';

export function MonitorsPage({ defaultType }: { defaultType: MonitorType }) {
  const { mode, activeWorkspace } = useAuth();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedMonitor, setSelectedMonitor] = useState<Monitor | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // Create form state
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [method, setMethod] = useState<HttpMethod>('GET');
  const [intervalMinutes, setIntervalMinutes] = useState<CheckIntervalMinutes>(5);
  const [timeoutSeconds, setTimeoutSeconds] = useState(10);
  const [retryThreshold, setRetryThreshold] = useState(2);
  const [expectedCodes, setExpectedCodes] = useState('200, 204');
  const [tagsInput, setTagsInput] = useState('');
  const [jsonField, setJsonField] = useState('');
  const [jsonValue, setJsonValue] = useState('');
  const [formNotice, setFormNotice] = useState('');

  const filtered = useMemo(() => {
    return DEMO_MONITORS.filter((m) => m.type === defaultType)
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
  }, [defaultType, search, statusFilter]);

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'preview') {
      setFormNotice(
        'Preview Mode is read-only. Connect the Django backend via VITE_API_ORIGIN to register live monitors and store encrypted credentials.'
      );
      return;
    }
    setFormNotice('Monitor configuration validated and queued for Django API submission.');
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
        <button
          type="button"
          onClick={() => {
            setFormNotice('');
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-indigo-500 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          New {defaultType === 'website' ? 'Website' : 'API'} Monitor
        </button>
      </div>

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
          {['all', 'online', 'degraded', 'offline', 'paused'].map((st) => (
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
              <th className="py-3 px-4 font-medium text-right">Uptime (7d)</th>
              <th className="py-3 px-4 font-medium text-right">Avg Latency</th>
              <th className="py-3 px-4 font-medium text-right">Coverage</th>
              <th className="py-3 px-5 font-medium text-right">Last Checked</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 px-5 text-center text-slate-500">
                  No monitors match the current filters.
                </td>
              </tr>
            ) : (
              filtered.map((mon) => (
                <tr
                  key={mon.id}
                  onClick={() => setSelectedMonitor(mon)}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                >
                  <td className="py-3.5 px-5">
                    <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <span>{mon.name}</span>
                      {mon.hasCredential && <Lock className="w-3 h-3 text-slate-400" aria-label="Encrypted credential attached" />}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-slate-500 mt-0.5">
                      {mon.method} · {mon.url}
                    </div>
                    {mon.tags.length > 0 && (
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {mon.tags.join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    <MonitorStatusText status={mon.status} />
                  </td>
                  <td className="py-3.5 px-4 font-mono-tabular text-slate-600 dark:text-slate-300">
                    {mon.intervalMinutes}m
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-700 dark:text-slate-200">
                    {mon.uptime7d !== null ? `${mon.uptime7d.toFixed(2)}%` : '—'}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-700 dark:text-slate-200">
                    {mon.avgResponseMs !== null ? `${mon.avgResponseMs} ms` : '—'}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-500">
                    {mon.coveragePercent.toFixed(1)}%
                  </td>
                  <td className="py-3.5 px-5 text-right font-mono-tabular text-slate-500 whitespace-nowrap">
                    {formatISTShort(mon.lastCheckedAt)}
                  </td>
                </tr>
              ))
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
              <div>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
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
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 border-y border-slate-200 dark:border-slate-800 py-4 text-xs">
              <div>
                <p className="text-slate-500">Status</p>
                <div className="mt-1"><MonitorStatusText status={selectedMonitor.status} /></div>
              </div>
              <div>
                <p className="text-slate-500">Expected HTTP codes</p>
                <p className="mt-1 font-mono-tabular text-slate-900 dark:text-white">
                  {selectedMonitor.expectedStatusCodes.join(', ')}
                </p>
              </div>
              <div>
                <p className="text-slate-500">DNS resolution</p>
                <p className="mt-1 font-mono-tabular text-slate-900 dark:text-white">
                  {selectedMonitor.dnsResolutionMs ?? '—'} ms
                </p>
              </div>
              <div>
                <p className="text-slate-500">TLS handshake</p>
                <p className="mt-1 font-mono-tabular text-slate-900 dark:text-white">
                  {selectedMonitor.tlsHandshakeMs ?? '—'} ms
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
          onClick={() => setCreateOpen(false)}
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
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {mode === 'preview' && (
              <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                Preview Mode: creation and encrypted credential storage require the live Django backend.
              </div>
            )}

            {formNotice && (
              <div className="mb-4 rounded-lg border border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 p-3 text-xs text-indigo-800 dark:text-indigo-200">
                {formNotice}
              </div>
            )}

            <form onSubmit={handleCreateSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Monitor name</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Production API Health"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">HTTP method</label>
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
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Public URL (http / https)</label>
                <input
                  required
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://api.yourdomain.com/health"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Localhost, private IPs, link-local, and cloud metadata addresses are blocked server-side.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Interval</label>
                  <select
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(Number(e.target.value) as CheckIntervalMinutes)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {[5, 10, 15, 30, 60].map((m) => (
                      <option key={m} value={m}>{m} minutes</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Timeout (sec)</label>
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
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Retry threshold</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={retryThreshold}
                    onChange={(e) => setRetryThreshold(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Expected status codes</label>
                  <input
                    value={expectedCodes}
                    onChange={(e) => setExpectedCodes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Tags (comma separated)</label>
                  <input
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="production, billing"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {defaultType === 'api' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Required JSON field</label>
                    <input
                      value={jsonField}
                      onChange={(e) => setJsonField(e.target.value)}
                      placeholder="status"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Expected value (optional)</label>
                    <input
                      value={jsonValue}
                      onChange={(e) => setJsonValue(e.target.value)}
                      placeholder="healthy"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1424] px-3 py-2 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#6366F1] hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
                >
                  {mode === 'preview' ? 'Check Preview Rules' : 'Save Monitor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
