import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, FileDown, FileText, History, LayoutGrid } from 'lucide-react';
import { AnalyticsPage } from './AnalyticsPage';
import { ReportsPage } from './ReportsPage';
import { useAuth } from '../../contexts/AuthContext';
import { fetchAnalyticsOverview, fetchReportHistory } from '../../lib/reports';
import { cn, formatIST } from '../../lib/utils';

export type ReportsHubTab = 'overview' | 'analytics' | 'reports' | 'history';

const TABS: Array<{ id: ReportsHubTab; label: string; icon: typeof LayoutGrid }> = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'history', label: 'Export History', icon: History },
];

function ReportsOverviewPanel({ onJump }: { onJump: (t: ReportsHubTab) => void }) {
  const { activeWorkspace, mode } = useAuth();
  const workspaceId = activeWorkspace?.id ?? null;
  const isLive = mode === 'live' && Boolean(workspaceId);

  const analyticsQuery = useQuery({
    queryKey: ['analytics-overview', workspaceId],
    queryFn: () => fetchAnalyticsOverview(workspaceId),
    enabled: isLive,
  });

  const historyQuery = useQuery({
    queryKey: ['report-history', workspaceId],
    queryFn: () => fetchReportHistory(workspaceId),
    enabled: isLive,
  });

  const data = analyticsQuery.data;
  const history = historyQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            Reports & Analytics Overview
          </h2>
          <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5">
            Real PostgreSQL metrics paired with branded PDF and formula-safe CSV exports.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onJump('reports')}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-semibold cursor-pointer transition-colors"
        >
          <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
          Generate Report
        </button>
      </div>

      {!isLive ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          Preview Mode is read-only. Connect the Django backend to inspect live analytics and export history.
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4">
            <p className="text-xs text-[#64748B]">Recorded Checks (30d)</p>
            <p className="mt-1.5 text-2xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
              {data ? data.total_checks_30d : '—'}
            </p>
          </div>
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4">
            <p className="text-xs text-[#64748B]">Avg / p95 Latency</p>
            <p className="mt-1.5 text-2xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
              {data?.average_response_ms !== null && data?.average_response_ms !== undefined
                ? `${Math.round(data.average_response_ms)} ms`
                : 'N/A'}
            </p>
            <p className="text-[11px] font-mono-tabular text-[#64748B] mt-0.5">
              p95:{' '}
              {data?.p95_response_ms !== null && data?.p95_response_ms !== undefined
                ? `${Math.round(data.p95_response_ms)} ms`
                : 'N/A'}
            </p>
          </div>
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4">
            <p className="text-xs text-[#64748B]">Active Incidents</p>
            <p className="mt-1.5 text-2xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
              {data ? data.active_incidents : '—'}
            </p>
          </div>
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4">
            <p className="text-xs text-[#64748B]">Recent Exports</p>
            <p className="mt-1.5 text-2xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
              {history.length}
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          {
            title: 'Analytics & Percentiles',
            desc: 'Inspect p50, p95, and p99 response latency, HTTP status distributions, and monitoring coverage.',
            tab: 'analytics' as ReportsHubTab,
            cta: 'Open Analytics',
          },
          {
            title: 'PDF & CSV Builder',
            desc: 'Generate daily, weekly, monthly, individual service, incident, SSL/domain, or custom range reports.',
            tab: 'reports' as ReportsHubTab,
            cta: 'Open Builder',
          },
          {
            title: 'Export & Delivery History',
            desc: 'Audit every generated PDF/CSV download and scheduled Telegram report delivery status.',
            tab: 'history' as ReportsHubTab,
            cta: 'View History',
          },
        ].map((card) => (
          <div
            key={card.title}
            className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 flex flex-col"
          >
            <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">{card.title}</h3>
            <p className="mt-1.5 text-xs text-[#52645D] dark:text-[#94A3B8] leading-relaxed flex-1">
              {card.desc}
            </p>
            <button
              type="button"
              onClick={() => onJump(card.tab)}
              className="mt-4 w-fit text-xs font-semibold text-[#047857] dark:text-[#10B981] hover:underline cursor-pointer"
            >
              {card.cta} →
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ExportHistoryPanel() {
  const { activeWorkspace, mode } = useAuth();
  const workspaceId = activeWorkspace?.id ?? null;
  const isLive = mode === 'live' && Boolean(workspaceId);

  const historyQuery = useQuery({
    queryKey: ['report-history', workspaceId],
    queryFn: () => fetchReportHistory(workspaceId),
    enabled: isLive,
  });

  const history = historyQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">Export History</h2>
        <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5">
          Latest PDF exports, CSV downloads, and Telegram scheduled report runs for this workspace.
        </p>
      </div>

      {!isLive ? (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-8 text-center text-xs text-[#64748B]">
          Preview Mode has no persisted export runs. Connect the Django backend to audit report generation history.
        </div>
      ) : historyQuery.isLoading ? (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-6 text-xs text-[#64748B]">
          Loading export history…
        </div>
      ) : history.length === 0 ? (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-8 text-center text-xs text-[#64748B]">
          No reports exported yet. Open the Reports tab to download your first PDF or CSV.
        </div>
      ) : (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#0B1218] text-[#64748B]">
              <tr>
                <th className="py-3 px-5 font-medium">Type</th>
                <th className="py-3 px-4 font-medium">Source</th>
                <th className="py-3 px-4 font-medium">Format</th>
                <th className="py-3 px-4 font-medium">Service</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-5 font-medium text-right">Created (IST)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
              {history.map((run) => (
                <tr key={run.id} className="hover:bg-[#F4F7F6] dark:hover:bg-[#17232D]/50">
                  <td className="py-3 px-5 font-medium capitalize text-[#10241D] dark:text-[#F8FAFC]">
                    {run.report_type.replace('_', ' ')}
                  </td>
                  <td className="py-3 px-4 capitalize text-[#52645D] dark:text-[#94A3B8]">
                    {run.trigger_source.replace('_', ' ')}
                  </td>
                  <td className="py-3 px-4 uppercase font-mono-tabular text-[#64748B]">
                    {run.export_format || 'telegram'}
                  </td>
                  <td className="py-3 px-4 text-[#52645D] dark:text-[#94A3B8]">
                    {run.monitor_name || 'All services'}
                  </td>
                  <td className="py-3 px-4 capitalize">
                    <span
                      className={
                        run.status === 'sent'
                          ? 'text-[#047857] dark:text-[#22C55E] font-medium'
                          : run.status === 'failed'
                          ? 'text-red-600 dark:text-[#EF4444] font-medium'
                          : 'text-amber-600 dark:text-[#F59E0B] font-medium'
                      }
                    >
                      {run.status}
                    </span>
                    {run.delivery_error && (
                      <span className="block text-[11px] text-[#64748B] max-w-xs truncate">
                        {run.delivery_error}
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-5 text-right font-mono-tabular text-[#64748B] whitespace-nowrap">
                    {formatIST(run.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ReportsHubPage({ defaultTab = 'reports' }: { defaultTab?: ReportsHubTab }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const paramTab = searchParams.get('tab') as ReportsHubTab | null;
  const resolvedInitial =
    paramTab && TABS.some((t) => t.id === paramTab) ? paramTab : defaultTab;

  const [tab, setTab] = useState<ReportsHubTab>(resolvedInitial);

  useEffect(() => {
    const next = paramTab && TABS.some((t) => t.id === paramTab) ? paramTab : defaultTab;
    setTab(next);
  }, [defaultTab, paramTab]);

  const selectTab = (next: ReportsHubTab) => {
    setTab(next);
    if (next === 'analytics') navigate('/app/analytics', { replace: true });
    else if (next === 'reports') navigate('/app/reports', { replace: true });
    else navigate(`/app/reports?tab=${next}`, { replace: true });
  };

  return (
    <div className="space-y-6">
      <div
        role="tablist"
        aria-label="Reports and analytics sections"
        className="flex flex-wrap items-center gap-1 border-b border-[#DDE7E3] dark:border-[#1D2B35]"
      >
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => selectTab(t.id)}
              className={cn(
                'inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors cursor-pointer whitespace-nowrap',
                active
                  ? 'border-[#047857] dark:border-[#10B981] text-[#047857] dark:text-[#10B981]'
                  : 'border-transparent text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC]'
              )}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'overview' && <ReportsOverviewPanel onJump={selectTab} />}
      {tab === 'analytics' && <AnalyticsPage />}
      {tab === 'reports' && <ReportsPage />}
      {tab === 'history' && <ExportHistoryPanel />}
    </div>
  );
}
