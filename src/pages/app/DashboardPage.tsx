import { useState } from 'react';
import { Link } from 'react-router-dom';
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
import { AlertTriangle, ArrowUpRight, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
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
import { MonitorStatusText } from '../../components/common/StatusText';
import { cn, formatISTShort } from '../../lib/utils';

type UptimeRange = '24h' | '7d' | '30d';

export function DashboardPage() {
  const { mode } = useAuth();
  const [range, setRange] = useState<UptimeRange>('7d');

  const total = DEMO_MONITORS.length;
  const online = DEMO_MONITORS.filter((m) => m.status === 'online').length;
  const offline = DEMO_MONITORS.filter((m) => m.status === 'offline').length;
  const degraded = DEMO_MONITORS.filter((m) => m.status === 'degraded').length;
  const avgResp = Math.round(
    DEMO_MONITORS.reduce((sum, m) => sum + (m.avgResponseMs || 0), 0) / Math.max(total, 1)
  );
  const avgUptime = (
    DEMO_MONITORS.filter((m) => m.uptime7d !== null).reduce((sum, m) => sum + (m.uptime7d || 0), 0) /
    Math.max(DEMO_MONITORS.filter((m) => m.uptime7d !== null).length, 1)
  ).toFixed(2);
  const activeIncidents = DEMO_INCIDENTS.filter((i) => i.status !== 'resolved').length;
  const expiringSsl = DEMO_SSL_CERTS.filter((c) => c.daysRemaining <= 14).length;

  const availabilityComparison = DEMO_MONITORS.map((m) => ({
    name: m.name.split(' ')[0],
    uptime: m.uptime30d ?? 0,
  }));

  const kpis = [
    { label: 'Total monitors', value: String(total), sub: `${online} online · ${degraded} degraded · ${offline} offline` },
    { label: 'Average response', value: `${avgResp} ms`, sub: 'Across active endpoints' },
    { label: 'Uptime (7d)', value: `${avgUptime}%`, sub: 'Excludes unobserved windows' },
    { label: 'Active incidents', value: String(activeIncidents), sub: `${expiringSsl} SSL expiring ≤ 14d` },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Operational Overview
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {mode === 'preview'
              ? 'Showing demonstration records. Connect Django + Neon PostgreSQL for live check statistics.'
              : 'Live monitoring telemetry recorded in PostgreSQL (timestamps in IST).'}
          </p>
        </div>
        <Link
          to="/app/monitors"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-[#22D3EE] hover:underline"
        >
          Manage monitors
          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
        </Link>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5"
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">{kpi.label}</p>
            <p className="mt-2 text-2xl font-semibold font-mono-tabular text-slate-900 dark:text-white">
              {kpi.value}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500">{kpi.sub}</p>
          </div>
        ))}
      </div>

      {/* Main Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Response Time History</h3>
              <p className="text-xs text-slate-500">Website, Payments API, and Checkout Gateway (ms)</p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={DEMO_RESPONSE_SERIES} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
                <XAxis dataKey="time" tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} unit="ms" />
                <Tooltip contentStyle={{ backgroundColor: '#0D1424', borderColor: '#1E293B', borderRadius: 8, fontSize: 12, color: '#F1F5F9' }} />
                <Line type="monotone" dataKey="website" name="Website" stroke="#22D3EE" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="api" name="Payments API" stroke="#6366F1" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="checkout" name="Checkout" stroke="#F59E0B" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Uptime Trend</h3>
              <p className="text-xs text-slate-500">Observed availability percentage</p>
            </div>
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(['24h', '7d', '30d'] as UptimeRange[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRange(r)}
                  className={cn(
                    'px-2 py-1 text-[11px] font-medium rounded-md cursor-pointer transition-colors',
                    range === r
                      ? 'bg-white dark:bg-[#111C30] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  )}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={DEMO_UPTIME_SERIES[range]} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="uptimeFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22C55E" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#22C55E" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis domain={[95, 100]} tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} unit="%" />
                <Tooltip contentStyle={{ backgroundColor: '#0D1424', borderColor: '#1E293B', borderRadius: 8, fontSize: 12, color: '#F1F5F9' }} />
                <Area type="monotone" dataKey="uptime" stroke="#22C55E" strokeWidth={2} fill="url(#uptimeFill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Secondary Charts Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">Service Availability (30d)</h3>
          <p className="text-xs text-slate-500 mb-4">Comparative uptime by monitor</p>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={availabilityComparison} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis domain={[95, 100]} tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ backgroundColor: '#0D1424', borderColor: '#1E293B', borderRadius: 8, fontSize: 12, color: '#F1F5F9' }} />
                <Bar dataKey="uptime" fill="#6366F1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">HTTP Status Distribution</h3>
          <p className="text-xs text-slate-500 mb-3">Recorded check responses</p>
          <div className="h-40 flex items-center">
            <ResponsiveContainer width="55%" height="100%">
              <PieChart>
                <Pie data={DEMO_STATUS_DISTRIBUTION} dataKey="count" nameKey="code" innerRadius={36} outerRadius={58} paddingAngle={2}>
                  {DEMO_STATUS_DISTRIBUTION.map((entry) => (
                    <Cell key={entry.code} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ backgroundColor: '#0D1424', borderColor: '#1E293B', borderRadius: 8, fontSize: 11, color: '#F1F5F9' }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="w-[45%] space-y-1.5 text-[11px]">
              {DEMO_STATUS_DISTRIBUTION.map((s) => (
                <div key={s.code} className="flex items-center justify-between gap-2">
                  <span className="truncate text-slate-600 dark:text-slate-300">{s.code.split(' ')[0]}</span>
                  <span className="font-mono-tabular text-slate-500">{s.count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">Incident Frequency</h3>
          <p className="text-xs text-slate-500 mb-4">Opened incidents per day (7d)</p>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={DEMO_INCIDENT_FREQUENCY} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
                <XAxis dataKey="period" tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ backgroundColor: '#0D1424', borderColor: '#1E293B', borderRadius: 8, fontSize: 12, color: '#F1F5F9' }} />
                <Bar dataKey="incidents" fill="#EF4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Tables: Recent Checks & Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Monitoring Activity</h3>
            <span className="text-[11px] text-slate-500">Asia/Kolkata (IST)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-100 dark:border-slate-800/80 text-slate-500">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Monitor</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">HTTP</th>
                  <th className="py-2.5 px-4 font-medium text-right">Latency</th>
                  <th className="py-2.5 px-5 font-medium text-right">Checked At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {DEMO_RECENT_CHECKS.map((chk) => (
                  <tr key={chk.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-5 font-medium text-slate-900 dark:text-slate-100">
                      {chk.monitorName}
                    </td>
                    <td className="py-3 px-4">
                      <MonitorStatusText status={chk.status} />
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                      {chk.httpStatus ?? '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300">
                      {chk.responseTimeMs !== null ? `${chk.responseTimeMs} ms` : '—'}
                    </td>
                    <td className="py-3 px-5 text-right font-mono-tabular text-slate-500 whitespace-nowrap">
                      {formatISTShort(chk.checkedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Recent Alerts</h3>
            <Link to="/app/notifications" className="text-xs text-indigo-600 dark:text-[#22D3EE] hover:underline">
              View all
            </Link>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {DEMO_NOTIFICATIONS.map((n) => (
              <div key={n.id} className="py-3 flex items-start gap-2.5">
                {n.type === 'ssl_expiry' ? (
                  <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-indigo-500 dark:text-[#22D3EE] shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100">{n.title}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{n.message}</p>
                  <p className="text-[11px] font-mono-tabular text-slate-400 mt-1">{formatISTShort(n.createdAt)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
