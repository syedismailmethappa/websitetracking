import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiRequest } from '../../lib/api';
import {
  DEMO_INCIDENT_FREQUENCY,
  DEMO_INCIDENTS,
  DEMO_MONITORS,
  DEMO_NOTIFICATIONS,
  DEMO_RECENT_CHECKS,
  DEMO_RESPONSE_SERIES,
  DEMO_SSL_CERTS,
  DEMO_STATUS_DISTRIBUTION,
  DEMO_UPTIME_SERIES,
} from '../../lib/demoData';
import { mapApiMonitor, type ApiMonitorPayload } from '../../lib/monitors';
import { fetchAnalyticsOverview } from '../../lib/reports';
import { fetchIncidents } from '../../lib/statusPages';
import { fetchNotifications, getChannelLabel } from '../../lib/notifications';
import { IncidentStatusText, MonitorStatusText } from '../../components/common/StatusText';
import { cn, formatISTShort } from '../../lib/utils';

type UptimeRange = '24h' | '7d' | '30d';

const TOOLTIP_STYLE = {
  backgroundColor: '#0B1218',
  borderColor: '#1D2B35',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#F8FAFC',
};

function codeColor(code: string): string {
  if (code.startsWith('2')) return '#22C55E';
  if (code.startsWith('3')) return '#38BDF8';
  if (code.startsWith('4')) return '#F59E0B';
  if (code.startsWith('5')) return '#EF4444';
  return '#64748B';
}

export function DashboardPage() {
  const { activeWorkspace, mode, isAuthenticated, checkingHealth } = useAuth();
  const [range, setRange] = useState<UptimeRange>('7d');

  const workspaceId = activeWorkspace?.id ?? null;
  const isLive = mode === 'live' && isAuthenticated && !checkingHealth && Boolean(workspaceId);

  const monitorsQuery = useQuery({
    queryKey: ['dashboard-monitors', workspaceId],
    enabled: isLive,
    queryFn: async () => {
      const payload = await apiRequest<ApiMonitorPayload[] | { results: ApiMonitorPayload[] }>(
        '/api/v1/monitors/',
        { workspaceId }
      );
      const list = Array.isArray(payload) ? payload : payload.results ?? [];
      return list.map(mapApiMonitor);
    },
  });

  const analyticsQuery = useQuery({
    queryKey: ['analytics-overview', workspaceId],
    enabled: isLive,
    queryFn: () => fetchAnalyticsOverview(workspaceId),
  });

  const incidentsQuery = useQuery({
    queryKey: ['incidents', workspaceId],
    enabled: isLive,
    queryFn: () => fetchIncidents(workspaceId),
  });

  const notificationsQuery = useQuery({
    queryKey: ['notifications', workspaceId],
    enabled: isLive,
    queryFn: () => fetchNotifications(workspaceId),
  });

  const monitors = isLive ? monitorsQuery.data ?? [] : DEMO_MONITORS;
  const incidents = isLive ? incidentsQuery.data ?? [] : DEMO_INCIDENTS;
  const notifications = isLive ? notificationsQuery.data ?? [] : DEMO_NOTIFICATIONS;

  const stats = useMemo(() => {
    const total = monitors.length;
    const online = monitors.filter((m) => m.status === 'online').length;
    const offline = monitors.filter((m) => m.status === 'offline').length;
    const degraded = monitors.filter((m) => m.status === 'degraded').length;
    const pausedOrUnknown = total - online - offline - degraded;

    const observedResp = monitors
      .map((m) => m.avgResponseMs)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const avgResp = isLive
      ? analyticsQuery.data?.average_response_ms ??
        (observedResp.length ? observedResp.reduce((a, b) => a + b, 0) / observedResp.length : null)
      : observedResp.length
      ? observedResp.reduce((a, b) => a + b, 0) / observedResp.length
      : null;

    const observedUptime = monitors
      .map((m) => (range === '24h' ? m.uptime24h : range === '30d' ? m.uptime30d : m.uptime7d))
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const avgUptime = observedUptime.length
      ? observedUptime.reduce((a, b) => a + b, 0) / observedUptime.length
      : null;

    const activeIncidents = isLive
      ? analyticsQuery.data?.active_incidents ?? incidents.filter((i) => i.status !== 'resolved').length
      : incidents.filter((i) => i.status !== 'resolved').length;

    const expiringSsl = isLive
      ? analyticsQuery.data?.expiring_ssl ?? null
      : DEMO_SSL_CERTS.filter((c) => c.daysRemaining <= 14).length;

    const avgCoverage = monitors.length
      ? monitors.reduce((acc, m) => acc + m.coveragePercent, 0) / monitors.length
      : null;

    return {
      total,
      online,
      offline,
      degraded,
      pausedOrUnknown,
      avgResp,
      avgUptime,
      activeIncidents,
      expiringSsl,
      avgCoverage,
    };
  }, [monitors, incidents, analyticsQuery.data, isLive, range]);

  const statusDistribution = useMemo(() => {
    if (isLive) {
      return (analyticsQuery.data?.status_distribution ?? []).map((item) => ({
        code: item.code,
        count: item.count,
        color: codeColor(item.code),
      }));
    }
    return DEMO_STATUS_DISTRIBUTION.map((d) => ({
      code: d.code,
      count: d.count,
      color: codeColor(d.code),
    }));
  }, [isLive, analyticsQuery.data]);

  const availabilityBars = useMemo(() => {
    if (isLive) {
      return (analyticsQuery.data?.monitors ?? [])
        .filter((m) => m.uptime_30d !== null)
        .slice(0, 8)
        .map((m) => ({
          name: m.name.length > 12 ? `${m.name.slice(0, 12)}…` : m.name,
          uptime: m.uptime_30d ?? 0,
        }));
    }
    return DEMO_MONITORS.filter((m) => m.uptime30d !== null).map((m) => ({
      name: m.name.split(' ')[0],
      uptime: m.uptime30d ?? 0,
    }));
  }, [isLive, analyticsQuery.data]);

  const liveLatencyBars = useMemo(() => {
    return (analyticsQuery.data?.monitors ?? [])
      .filter((m) => m.p50_ms !== null || m.p95_ms !== null)
      .slice(0, 8)
      .map((m) => ({
        name: m.name.length > 12 ? `${m.name.slice(0, 12)}…` : m.name,
        p50: m.p50_ms ?? 0,
        p95: m.p95_ms ?? 0,
      }));
  }, [analyticsQuery.data]);

  const latestTelegram = useMemo(() => {
    return notifications.filter((n) => n.channel === 'telegram').slice(0, 4);
  }, [notifications]);

  const kpis = [
    {
      label: 'Total Monitors',
      value: isLive && monitorsQuery.isLoading ? '—' : String(stats.total),
      sub: `${stats.pausedOrUnknown} paused / unobserved`,
      tone: 'text-[#10241D] dark:text-[#F8FAFC]',
    },
    {
      label: 'Online',
      value: isLive && monitorsQuery.isLoading ? '—' : String(stats.online),
      sub: 'Passing latest check',
      tone: 'text-[#047857] dark:text-[#22C55E]',
    },
    {
      label: 'Offline',
      value: isLive && monitorsQuery.isLoading ? '—' : String(stats.offline),
      sub: `${stats.activeIncidents} active incident${stats.activeIncidents === 1 ? '' : 's'}`,
      tone: stats.offline > 0 ? 'text-red-600 dark:text-[#EF4444]' : 'text-[#10241D] dark:text-[#F8FAFC]',
    },
    {
      label: 'Degraded',
      value: isLive && monitorsQuery.isLoading ? '—' : String(stats.degraded),
      sub: 'Above slow threshold',
      tone: stats.degraded > 0 ? 'text-amber-600 dark:text-[#F59E0B]' : 'text-[#10241D] dark:text-[#F8FAFC]',
    },
    {
      label: `Avg Uptime (${range})`,
      value: stats.avgUptime !== null ? `${stats.avgUptime.toFixed(2)}%` : 'Insufficient',
      sub:
        stats.avgCoverage !== null
          ? `${stats.avgCoverage.toFixed(1)}% coverage`
          : 'No recorded checks',
      tone: 'text-[#10241D] dark:text-[#F8FAFC]',
    },
    {
      label: 'Avg Response',
      value: stats.avgResp !== null ? `${Math.round(stats.avgResp)} ms` : 'N/A',
      sub:
        stats.expiringSsl !== null
          ? `${stats.expiringSsl} SSL ≤ 14d`
          : 'Measured latency',
      tone: 'text-[#10241D] dark:text-[#F8FAFC]',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC]">
            Observability Command Center
          </h2>
          <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5">
            {isLive
              ? 'Real telemetry read directly from PostgreSQL. Unobserved periods are excluded from uptime.'
              : 'Preview Mode: displaying clearly labeled demonstration data (read-only).'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#DDE7E3]/70 dark:bg-[#17232D]">
            {(['24h', '7d', '30d'] as UptimeRange[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={cn(
                  'px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer transition-colors',
                  range === r
                    ? 'bg-white dark:bg-[#111A22] text-[#10241D] dark:text-[#F8FAFC] shadow-xs'
                    : 'text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC]'
                )}
              >
                {r}
              </button>
            ))}
          </div>
          <Link
            to="/app/monitors"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#047857] dark:text-[#10B981] hover:underline whitespace-nowrap"
          >
            Monitors
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* 6 Compact KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4"
          >
            <p className="text-[11px] font-medium text-[#52645D] dark:text-[#94A3B8] truncate">
              {kpi.label}
            </p>
            <p className={cn('mt-1.5 text-xl font-semibold font-mono-tabular truncate', kpi.tone)}>
              {kpi.value}
            </p>
            <p className="mt-1 text-[11px] text-[#64748B] truncate">{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* Middle Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                {isLive ? 'Latency Percentiles by Service (p50 / p95)' : 'Response Time History (Demo)'}
              </h3>
              <p className="text-xs text-[#64748B]">
                {isLive
                  ? 'Measured from persisted MonitorCheck rows (last 30 days).'
                  : 'Sample millisecond series for demonstration only.'}
              </p>
            </div>
          </div>

          {isLive ? (
            liveLatencyBars.length === 0 ? (
              <div className="h-60 flex items-center justify-center text-xs text-[#64748B]">
                Insufficient monitoring data — run checks to record real latency metrics.
              </div>
            ) : (
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={liveLatencyBars} margin={{ top: 6, right: 10, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(100,116,139,0.16)" vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} unit="ms" />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Bar dataKey="p50" name="p50 ms" fill="#10B981" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="p95" name="p95 ms" fill="#38BDF8" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={DEMO_RESPONSE_SERIES} margin={{ top: 6, right: 10, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(100,116,139,0.16)" vertical={false} />
                  <XAxis dataKey="time" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} unit="ms" />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Line type="monotone" dataKey="api" name="Payments API" stroke="#10B981" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="website" name="Website" stroke="#38BDF8" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="checkout" name="Checkout" stroke="#F59E0B" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
              {isLive ? 'Observed Availability (30d)' : `Uptime Trend (${range} Demo)`}
            </h3>
            <p className="text-xs text-[#64748B]">Unobserved periods are excluded, never assumed 100%.</p>
          </div>
          {isLive ? (
            availabilityBars.length === 0 ? (
              <div className="h-60 flex items-center justify-center text-xs text-[#64748B]">
                No observed 30-day uptime samples recorded yet.
              </div>
            ) : (
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={availabilityBars} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(100,116,139,0.16)" vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: '#64748B', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis domain={[90, 100]} tick={{ fill: '#64748B', fontSize: 10 }} axisLine={false} tickLine={false} unit="%" />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Bar dataKey="uptime" name="Uptime %" fill="#10B981" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={DEMO_UPTIME_SERIES[range]} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dashUptimeEmerald" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10B981" stopOpacity={0.24} />
                      <stop offset="95%" stopColor="#10B981" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(100,116,139,0.16)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis domain={[95, 100]} tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} unit="%" />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Area type="monotone" dataKey="uptime" stroke="#10B981" strokeWidth={2} fill="url(#dashUptimeEmerald)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Status Distribution & Incidents Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC] mb-1">
            Status Code Distribution
          </h3>
          <p className="text-xs text-[#64748B] mb-4">
            {isLive ? 'Recorded HTTP responses (30d).' : 'Sample HTTP responses (demo).'}
          </p>
          {statusDistribution.length === 0 ? (
            <div className="h-44 flex items-center justify-center text-xs text-[#64748B]">
              No HTTP response codes recorded yet.
            </div>
          ) : (
            <div className="h-44 flex items-center">
              <ResponsiveContainer width="52%" height="100%">
                <PieChart>
                  <Pie
                    data={statusDistribution}
                    dataKey="count"
                    nameKey="code"
                    innerRadius={38}
                    outerRadius={60}
                    paddingAngle={2}
                  >
                    {statusDistribution.map((entry) => (
                      <Cell key={entry.code} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                </PieChart>
              </ResponsiveContainer>
              <div className="w-[48%] space-y-1.5 text-xs">
                {statusDistribution.slice(0, 6).map((s) => (
                  <div key={s.code} className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 truncate text-[#52645D] dark:text-[#94A3B8]">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: s.color }}
                        aria-hidden="true"
                      />
                      {s.code}
                    </span>
                    <span className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">{s.count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                Recent Incidents
              </h3>
              <p className="text-xs text-[#64748B]">
                {isLive ? 'Latest workspace incidents.' : 'Sample incident frequency & log (demo).'}
              </p>
            </div>
            <Link
              to="/app/incidents"
              className="text-xs font-medium text-[#047857] dark:text-[#10B981] hover:underline"
            >
              Incidents & AI
            </Link>
          </div>

          {isLive ? (
            incidents.length === 0 ? (
              <div className="h-44 flex items-center justify-center text-xs text-[#64748B]">
                No incidents recorded for this workspace.
              </div>
            ) : (
              <div className="divide-y divide-[#DDE7E3]/70 dark:divide-[#1D2B35]">
                {incidents.slice(0, 4).map((inc) => (
                  <div key={inc.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-[#10241D] dark:text-[#F8FAFC] truncate">
                        {inc.title}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-[#64748B]">
                        {inc.monitorName} · {formatISTShort(inc.startedAt)}
                      </p>
                    </div>
                    <IncidentStatusText status={inc.status} />
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={DEMO_INCIDENT_FREQUENCY} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(100,116,139,0.16)" vertical={false} />
                  <XAxis dataKey="period" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="incidents" name="Incidents" fill="#EF4444" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Tables: Monitored Services Health + Telegram / SSL Warnings */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#DDE7E3] dark:border-[#1D2B35] flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
              {isLive ? 'Monitored Services Health' : 'Monitored Services & Recent Checks (Demo)'}
            </h3>
            <span className="text-[11px] font-mono-tabular text-[#64748B]">IST</span>
          </div>
          <div className="overflow-x-auto">
            {isLive ? (
              monitors.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#64748B]">
                  No monitors configured yet.{' '}
                  <Link to="/app/monitors" className="text-[#047857] dark:text-[#10B981] font-medium hover:underline">
                    Add your first monitor
                  </Link>
                  .
                </div>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-[#DDE7E3]/70 dark:border-[#1D2B35] text-[#64748B]">
                    <tr>
                      <th className="py-2.5 px-5 font-medium">Service</th>
                      <th className="py-2.5 px-4 font-medium">Status</th>
                      <th className="py-2.5 px-4 font-medium text-right">HTTP</th>
                      <th className="py-2.5 px-4 font-medium text-right">Coverage</th>
                      <th className="py-2.5 px-4 font-medium text-right">Latency</th>
                      <th className="py-2.5 px-5 font-medium text-right">Last Check</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
                    {monitors.slice(0, 8).map((m) => (
                      <tr key={m.id} className="hover:bg-[#F4F7F6] dark:hover:bg-[#17232D]/50">
                        <td className="py-3 px-5 font-medium text-[#10241D] dark:text-[#F8FAFC]">
                          {m.name}
                          <span className="block font-mono-tabular text-[11px] text-[#64748B] truncate max-w-[240px]">
                            {m.url}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <MonitorStatusText status={m.status} />
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-[#52645D] dark:text-[#94A3B8]">
                          {m.lastStatusCode ?? '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-[#52645D] dark:text-[#94A3B8]">
                          {m.coveragePercent.toFixed(1)}%
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-[#52645D] dark:text-[#94A3B8]">
                          {m.avgResponseMs !== null ? `${Math.round(m.avgResponseMs)} ms` : '—'}
                        </td>
                        <td className="py-3 px-5 text-right font-mono-tabular text-[#64748B] whitespace-nowrap">
                          {formatISTShort(m.lastCheckedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="border-b border-[#DDE7E3]/70 dark:border-[#1D2B35] text-[#64748B]">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Service</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                    <th className="py-2.5 px-4 font-medium text-right">HTTP</th>
                    <th className="py-2.5 px-4 font-medium text-right">Latency</th>
                    <th className="py-2.5 px-5 font-medium text-right">Checked At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
                  {DEMO_RECENT_CHECKS.map((chk) => (
                    <tr key={chk.id} className="hover:bg-[#F4F7F6] dark:hover:bg-[#17232D]/50">
                      <td className="py-3 px-5 font-medium text-[#10241D] dark:text-[#F8FAFC]">
                        {chk.monitorName}
                      </td>
                      <td className="py-3 px-4">
                        <MonitorStatusText status={chk.status} />
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-[#52645D] dark:text-[#94A3B8]">
                        {chk.httpStatus ?? '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-[#52645D] dark:text-[#94A3B8]">
                        {chk.responseTimeMs !== null ? `${chk.responseTimeMs} ms` : '—'}
                      </td>
                      <td className="py-3 px-5 text-right font-mono-tabular text-[#64748B] whitespace-nowrap">
                        {formatISTShort(chk.checkedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="lg:col-span-4 space-y-5">
          {/* Latest Telegram delivery status */}
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC] inline-flex items-center gap-1.5">
                <Send className="w-3.5 h-3.5 text-[#047857] dark:text-[#10B981]" aria-hidden="true" />
                Telegram & Alerts
              </h3>
              <Link
                to="/app/notifications"
                className="text-xs font-medium text-[#047857] dark:text-[#10B981] hover:underline"
              >
                View all
              </Link>
            </div>
            {(latestTelegram.length > 0 ? latestTelegram : notifications.slice(0, 3)).length === 0 ? (
              <p className="text-xs text-[#64748B]">No recent alert deliveries recorded.</p>
            ) : (
              <div className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
                {(latestTelegram.length > 0 ? latestTelegram : notifications.slice(0, 3)).map((n) => (
                  <div key={n.id} className="py-2.5 flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#10241D] dark:text-[#F8FAFC] truncate">
                        {n.title}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-[#64748B] mt-0.5">
                        {getChannelLabel(n.channel)} · {formatISTShort(n.createdAt)}
                      </p>
                    </div>
                    {n.deliveryStatus === 'sent' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#22C55E] shrink-0 mt-0.5" aria-label="Sent" />
                    ) : n.deliveryStatus === 'failed' ? (
                      <XCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0 mt-0.5" aria-label="Failed" />
                    ) : (
                      <Clock className="w-3.5 h-3.5 text-[#F59E0B] shrink-0 mt-0.5" aria-label="Pending" />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* SSL & Domain Warnings */}
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC] inline-flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                SSL & Domain Warnings
              </h3>
              <Link
                to="/app/ssl"
                className="text-xs font-medium text-[#047857] dark:text-[#10B981] hover:underline"
              >
                Inspect
              </Link>
            </div>
            {isLive ? (
              <p className="text-xs text-[#52645D] dark:text-[#94A3B8]">
                {stats.expiringSsl === null
                  ? 'Loading certificate warnings…'
                  : stats.expiringSsl === 0
                  ? 'No SSL certificates expiring within 14 days.'
                  : `${stats.expiringSsl} certificate${stats.expiringSsl === 1 ? '' : 's'} expiring within 14 days.`}
              </p>
            ) : (
              <div className="space-y-2">
                {DEMO_SSL_CERTS.filter((c) => c.daysRemaining <= 30)
                  .slice(0, 3)
                  .map((cert) => (
                    <div key={cert.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 truncate font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" aria-hidden="true" />
                        {cert.hostname}
                      </span>
                      <span className="font-mono-tabular text-[#F59E0B] shrink-0">
                        {cert.daysRemaining}d
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
