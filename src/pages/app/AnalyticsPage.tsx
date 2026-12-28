import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { FileDown } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { DEMO_MONITORS } from '../../lib/demoData';
import { fetchAnalyticsOverview } from '../../lib/reports';

export function AnalyticsPage() {
  const { activeWorkspace, mode } = useAuth();
  const workspaceId = activeWorkspace?.id ?? null;
  const isLive = mode === 'live' && Boolean(workspaceId);

  const analyticsQuery = useQuery({
    queryKey: ['analytics-overview', workspaceId],
    queryFn: () => fetchAnalyticsOverview(workspaceId),
    enabled: isLive,
  });

  const rows = isLive
    ? (analyticsQuery.data?.monitors ?? []).map((m) => ({
        id: m.id,
        name: m.name,
        shortName: m.name.length > 14 ? `${m.name.slice(0, 14)}…` : m.name,
        uptime24h: m.uptime_24h,
        uptime7d: m.uptime_7d,
        uptime30d: m.uptime_30d,
        coveragePercent: m.coverage_30d,
        p50: m.p50_ms,
        p95: m.p95_ms,
        p99: m.p99_ms,
        checks30d: m.checks_30d,
      }))
    : DEMO_MONITORS.map((m) => {
        const base = m.avgResponseMs || 150;
        return {
          id: m.id,
          name: m.name,
          shortName: m.name.split(' ')[0],
          uptime24h: m.uptime24h,
          uptime7d: m.uptime7d,
          uptime30d: m.uptime30d,
          coveragePercent: m.coveragePercent,
          p50: Math.round(base * 0.85),
          p95: Math.round(base * 1.45),
          p99: Math.round(base * 2.1),
          checks30d: 0,
        };
      });

  const chartData = rows
    .filter((r) => r.p50 !== null || r.p95 !== null || r.p99 !== null)
    .map((r) => ({
      name: r.shortName,
      p50: r.p50 ?? 0,
      p95: r.p95 ?? 0,
      p99: r.p99 ?? 0,
    }));

  const statusDist = analyticsQuery.data?.status_distribution ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            Analytics & Percentiles
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Unobserved windows are excluded from uptime percentages and reported separately as monitoring coverage.
          </p>
        </div>
        <Link
          to="/app/reports"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium transition-colors whitespace-nowrap"
        >
          <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
          Download PDF / CSV
        </Link>
      </div>

      {!isLive && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          Preview Mode displays sample latency percentiles. Connect the Django backend to view real database analytics.
        </div>
      )}

      {isLive && analyticsQuery.isError && (
        <div className="rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-xs text-red-800 dark:text-red-200">
          Failed to load analytics:{' '}
          {analyticsQuery.error instanceof Error ? analyticsQuery.error.message : 'Unknown error'}
        </div>
      )}

      {isLive && analyticsQuery.data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4">
            <p className="text-xs text-slate-500">Checks (30d)</p>
            <p className="text-xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-1">
              {analyticsQuery.data.total_checks_30d}
            </p>
          </div>
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4">
            <p className="text-xs text-slate-500">Avg / p95 latency</p>
            <p className="text-xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-1">
              {analyticsQuery.data.average_response_ms !== null
                ? `${Math.round(analyticsQuery.data.average_response_ms)} ms`
                : 'N/A'}
            </p>
            <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
              p95:{' '}
              {analyticsQuery.data.p95_response_ms !== null
                ? `${Math.round(analyticsQuery.data.p95_response_ms)} ms`
                : 'N/A'}
            </p>
          </div>
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4">
            <p className="text-xs text-slate-500">Active incidents</p>
            <p className="text-xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-1">
              {analyticsQuery.data.active_incidents}
            </p>
          </div>
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4">
            <p className="text-xs text-slate-500">Expiring SSL (≤14d)</p>
            <p className="text-xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-1">
              {analyticsQuery.data.expiring_ssl}
            </p>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5">
        <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC] mb-1">
          Response Latency Percentiles (p50 / p95 / p99)
        </h3>
        <p className="text-xs text-slate-500 mb-5">
          {isLive
            ? 'Computed directly from recorded MonitorCheck rows (last 30 days).'
            : 'Sample milliseconds across demonstration services.'}
        </p>
        {chartData.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-xs text-slate-500">
            No recorded latency samples yet. Run checks to populate real percentile analytics.
          </div>
        ) : (
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} unit="ms" />
                <Tooltip contentStyle={{ backgroundColor: '#0B1218', borderColor: '#1D2B35', borderRadius: 8, fontSize: 12, color: '#F1F5F9' }} />
                <Bar dataKey="p50" name="p50" fill="#38BDF8" radius={[3, 3, 0, 0]} />
                <Bar dataKey="p95" name="p95" fill="#10B981" radius={[3, 3, 0, 0]} />
                <Bar dataKey="p99" name="p99" fill="#F59E0B" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {isLive && statusDist.length > 0 && (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            HTTP Status Code Distribution (30d)
          </h3>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs font-mono-tabular">
            {statusDist.map((item) => (
              <span key={item.code} className="text-[#10241D] dark:text-[#CBD5E1]">
                {item.code}: <span className="font-semibold text-[#10241D] dark:text-[#F8FAFC]">{item.count}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#0B1218] text-slate-500">
            <tr>
              <th className="py-3 px-5 font-medium">Service</th>
              <th className="py-3 px-4 font-medium text-right">Uptime 24h</th>
              <th className="py-3 px-4 font-medium text-right">Uptime 7d</th>
              <th className="py-3 px-4 font-medium text-right">Uptime 30d</th>
              <th className="py-3 px-4 font-medium text-right">p95 ms</th>
              <th className="py-3 px-5 font-medium text-right">Monitoring Coverage</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
            {rows.map((m) => (
              <tr key={m.id}>
                <td className="py-3 px-5 font-medium text-[#10241D] dark:text-[#F8FAFC]">{m.name}</td>
                <td className="py-3 px-4 text-right font-mono-tabular">
                  {m.uptime24h !== null ? `${m.uptime24h.toFixed(2)}%` : 'Unobserved'}
                </td>
                <td className="py-3 px-4 text-right font-mono-tabular">
                  {m.uptime7d !== null ? `${m.uptime7d.toFixed(2)}%` : 'Unobserved'}
                </td>
                <td className="py-3 px-4 text-right font-mono-tabular">
                  {m.uptime30d !== null ? `${m.uptime30d.toFixed(2)}%` : 'Unobserved'}
                </td>
                <td className="py-3 px-4 text-right font-mono-tabular text-slate-500">
                  {m.p95 !== null ? `${Math.round(m.p95)} ms` : '—'}
                </td>
                <td className="py-3 px-5 text-right font-mono-tabular text-cyan-700 dark:text-[#38BDF8]">
                  {m.coveragePercent.toFixed(1)}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
