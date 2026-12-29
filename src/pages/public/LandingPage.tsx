import { Suspense, lazy, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, Globe, Loader2, Trash2 } from 'lucide-react';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { PublicFooter } from '../../components/layout/PublicFooter';
import { useTheme } from '../../contexts/ThemeContext';
import {
  PRESET_SITES,
  getPulseStatusLabel,
  runRealPulseCheck,
  type PulseCheckResult,
  type PulseStatus,
} from '../../lib/pulseCheck';
import { formatISTShort } from '../../lib/utils';

const Pulse3DScene = lazy(() =>
  import('../../components/pulse/Pulse3DScene').then((m) => ({ default: m.Pulse3DScene }))
);

const STORAGE_KEY = 'wpc-recent-checks';

function loadSavedHistory(): PulseCheckResult[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

function saveHistory(items: PulseCheckResult[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 8)));
  } catch {
    // Ignore storage errors
  }
}

function statusClass(status: PulseStatus): string {
  switch (status) {
    case 'reachable':
      return 'text-[#047857] dark:text-[#10B981]';
    case 'slow':
      return 'text-amber-700 dark:text-[#F59E0B]';
    case 'unreachable':
      return 'text-red-600 dark:text-[#EF4444]';
    default:
      return 'text-sky-700 dark:text-[#38BDF8]';
  }
}

export function LandingPage() {
  const { theme } = useTheme();
  const [urlInput, setUrlInput] = useState('https://example.com');
  const [status, setStatus] = useState<PulseStatus>('idle');
  const [latest, setLatest] = useState<PulseCheckResult | null>(() => {
    const initial = loadSavedHistory();
    return initial[0] ?? null;
  });
  const [history, setHistory] = useState<PulseCheckResult[]>(loadSavedHistory);
  const [error, setError] = useState('');
  const [pulseSeq, setPulseSeq] = useState(0);

  const activeHost = latest?.host || 'example.com';

  const runCheck = async (targetUrl?: string) => {
    const raw = (targetUrl ?? urlInput).trim();
    if (targetUrl) {
      setUrlInput(targetUrl);
    }
    setError('');
    setStatus('checking');
    try {
      const result = await runRealPulseCheck(raw);
      setLatest(result);
      setStatus(result.status);
      setPulseSeq((n) => n + 1);
      setHistory((prev) => {
        const next = [result, ...prev.filter((item) => item.id !== result.id)].slice(0, 8);
        saveHistory(next);
        return next;
      });
    } catch (err) {
      setStatus(latest?.status ?? 'idle');
      setError(err instanceof Error ? err.message : 'Unable to check that website address.');
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runCheck();
  };

  const handleClearHistory = () => {
    setHistory([]);
    setLatest(null);
    setStatus('idle');
    saveHistory([]);
  };

  const currentDisplayStatus: PulseStatus =
    status === 'checking' ? 'checking' : latest ? latest.status : 'idle';

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7F6] dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]">
      <PublicHeader />

      <main className="flex-1">
        {/* Section 1: Simple URL Pulse Check + Real 3D Pulse Globe */}
        <section className="max-w-[1200px] mx-auto px-5 pt-10 pb-12 lg:pt-14 lg:pb-16 space-y-8">
          <div className="max-w-2xl space-y-3">
            <h1
              className="text-3xl sm:text-4xl lg:text-[44px] font-semibold tracking-tight leading-[1.1] text-[#10241D] dark:text-[#F8FAFC]"
              style={{ textWrap: 'balance' }}
            >
              Website Pulse Check
            </h1>
            <p className="text-sm sm:text-base text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
              Enter any website URL to run a live reachability check and watch its real-time signal pulse in 3D.
            </p>
          </div>

          {/* Clean single-row URL checker with Globe/URL icon */}
          <div className="space-y-3">
            <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Globe
                  className="w-4 h-4 text-[#047857] dark:text-[#10B981] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <label htmlFor="pulse-url-input" className="sr-only">
                  Website URL
                </label>
                <input
                  id="pulse-url-input"
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://example.com"
                  autoComplete="url"
                  className="w-full h-11 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] pl-10 pr-4 text-sm text-[#10241D] dark:text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                />
              </div>

              <button
                type="submit"
                disabled={status === 'checking'}
                className="h-11 px-6 rounded-lg bg-[#047857] dark:bg-[#10B981] text-white dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] disabled:opacity-60 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {status === 'checking' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    Checking...
                  </>
                ) : (
                  <>
                    <Activity className="w-4 h-4" aria-hidden="true" />
                    Check Pulse
                  </>
                )}
              </button>
            </form>

            {error && (
              <p role="alert" className="text-xs text-red-600 dark:text-[#EF4444]">
                {error}
              </p>
            )}

            {/* Interactive quick-check site buttons + quiet metadata line */}
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[#64748B] mr-1">Try:</span>
                {PRESET_SITES.map((site) => (
                  <button
                    key={site.url}
                    type="button"
                    disabled={status === 'checking'}
                    onClick={() => void runCheck(site.url)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC] hover:border-[#10B981]/50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Globe className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {site.label}
                  </button>
                ))}
              </div>

              {latest && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#52645D] dark:text-[#94A3B8] tabular-nums">
                  <span className={`font-semibold ${statusClass(latest.status)}`}>
                    {getPulseStatusLabel(latest.status)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
                    {latest.latencyMs !== null ? `${latest.latencyMs} ms` : 'No response'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatISTShort(latest.checkedAt)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Interactive 3D Website Pulse Globe */}
          <Suspense
            fallback={
              <div className="w-full h-[380px] sm:h-[440px] lg:h-[480px] rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#EEF3F1] dark:bg-[#080D12] flex flex-col items-center justify-center gap-2 text-xs text-[#52645D] dark:text-[#94A3B8]">
                <Loader2 className="w-5 h-5 animate-spin text-[#047857] dark:text-[#10B981]" aria-hidden="true" />
                <span>Loading 3D pulse globe...</span>
              </div>
            }
          >
            <Pulse3DScene
              status={currentDisplayStatus}
              latencyMs={latest?.latencyMs ?? null}
              activeHost={activeHost}
              history={history}
              pulseSeq={pulseSeq}
              isDark={theme === 'dark'}
              onQuickCheck={() => void runCheck()}
              checking={status === 'checking'}
            />
          </Suspense>

          <p className="text-xs text-[#64748B]">
            Drag to rotate and scroll to zoom. Browser checks measure live reachability and round-trip latency; for scheduled 24/7 monitoring and HTTP status history, open the console.
          </p>
        </section>

        {/* Section 2: Recent Checks + Simple 3-item summary */}
        <section className="border-t border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] py-12 lg:py-16">
          <div className="max-w-[1200px] mx-auto px-5 space-y-12">
            {history.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-lg font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC]">
                    Recent Checks
                  </h2>
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="inline-flex items-center gap-1.5 text-xs text-[#64748B] hover:text-red-600 dark:hover:text-[#EF4444] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Clear
                  </button>
                </div>

                <div className="overflow-x-auto border border-[#DDE7E3] dark:border-[#1D2B35] rounded-xl bg-[#F4F7F6]/40 dark:bg-[#111A22]">
                  <table className="w-full text-xs text-left">
                    <thead className="border-b border-[#DDE7E3] dark:border-[#1D2B35] text-[#64748B]">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Website</th>
                        <th className="py-2.5 px-4 font-medium">Result</th>
                        <th className="py-2.5 px-4 font-medium">Latency</th>
                        <th className="py-2.5 px-4 font-medium text-right">Checked</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DDE7E3]/70 dark:divide-[#1D2B35]">
                      {history.map((item) => (
                        <tr key={item.id}>
                          <td className="py-3 px-4 font-medium text-[#10241D] dark:text-[#F8FAFC]">
                            <button
                              type="button"
                              onClick={() => void runCheck(item.url)}
                              className="inline-flex items-center gap-2 hover:text-[#047857] dark:hover:text-[#10B981] transition-colors cursor-pointer"
                            >
                              <Globe className="w-3.5 h-3.5 text-[#64748B] shrink-0" aria-hidden="true" />
                              <span className="truncate max-w-[260px]">{item.host}</span>
                            </button>
                          </td>
                          <td className={`py-3 px-4 font-semibold ${statusClass(item.status)}`}>
                            {getPulseStatusLabel(item.status)}
                          </td>
                          <td className="py-3 px-4 font-mono-tabular text-[#52645D] dark:text-[#94A3B8]">
                            {item.latencyMs !== null ? `${item.latencyMs} ms` : '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular text-[#64748B]">
                            {formatISTShort(item.checkedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-2">
              <div className="border-t border-[#DDE7E3] dark:border-[#1D2B35] pt-4 space-y-1.5">
                <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                  Live URL Check
                </h3>
                <p className="text-xs text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
                  Tests real browser reachability and round-trip latency against any public website URL.
                </p>
              </div>

              <div className="border-t border-[#DDE7E3] dark:border-[#1D2B35] pt-4 space-y-1.5">
                <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                  3D Pulse Globe
                </h3>
                <p className="text-xs text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
                  Visualizes each ping with live wavefront rings, heartbeat frequency, and orbiting probes.
                </p>
              </div>

              <div className="border-t border-[#DDE7E3] dark:border-[#1D2B35] pt-4 space-y-1.5">
                <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                  Monitoring Console
                </h3>
                <p className="text-xs text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
                  Manage SSL, DNS, incidents, reports, and status pages inside the workspace console.
                </p>
                <Link
                  to="/app"
                  className="inline-flex items-center gap-1.5 pt-1 text-xs font-semibold text-[#047857] dark:text-[#10B981] hover:underline"
                >
                  Open Console
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
