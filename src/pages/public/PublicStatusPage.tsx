import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Calendar, CheckCircle2, XCircle } from 'lucide-react';
import { BrandMark } from '../../components/common/BrandMark';
import { IncidentStatusText, MonitorStatusText } from '../../components/common/StatusText';
import { DEMO_INCIDENTS, DEMO_MAINTENANCE, DEMO_STATUS_PAGE } from '../../lib/demoData';
import { formatIST } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';

export function PublicStatusPage() {
  const { slug } = useParams();
  const { mode } = useAuth();
  const page = DEMO_STATUS_PAGE;
  const activeIncidents = DEMO_INCIDENTS.filter((i) => i.status !== 'resolved');
  const resolvedIncidents = DEMO_INCIDENTS.filter((i) => i.status === 'resolved');

  const hasOffline = page.components.some((c) => c.status === 'offline');
  const hasDegraded = page.components.some((c) => c.status === 'degraded');

  const overallBanner = hasOffline
    ? {
        label: 'Partial System Outage',
        sub: 'One or more public components are currently unavailable.',
        cls: 'border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-800 dark:text-red-200',
        Icon: XCircle,
      }
    : hasDegraded
    ? {
        label: 'Degraded Performance',
        sub: 'Some components are experiencing elevated latency.',
        cls: 'border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200',
        Icon: AlertTriangle,
      }
    : {
        label: 'All Systems Operational',
        sub: 'Every monitored public component is responding normally.',
        cls: 'border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-200',
        Icon: CheckCircle2,
      };

  const BannerIcon = overallBanner.Icon;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#080D17] text-slate-900 dark:text-slate-100">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1424]">
        <div className="max-w-4xl mx-auto px-5 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark className="w-6 h-6 shrink-0" />
            <span className="font-semibold text-sm sm:text-base truncate">{page.logoLabel} Status</span>
          </div>
          <Link to="/" className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap">
            Powered by PulseWatch AI
          </Link>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-5 py-10 space-y-8">
        {mode === 'preview' && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Demonstration status page for slug <span className="font-mono-tabular">/status/{slug || page.slug}</span>. Connect Django for live public availability feeds.
          </p>
        )}

        <div className={`rounded-xl border p-5 flex items-start gap-3 ${overallBanner.cls}`}>
          <BannerIcon className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h1 className="text-lg font-semibold">{overallBanner.label}</h1>
            <p className="text-sm opacity-90 mt-0.5">{overallBanner.sub}</p>
          </div>
        </div>

        {/* Components with 90-day uptime bars */}
        <section className="space-y-4">
          <div className="flex items-baseline justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Service Components</h2>
            <span className="text-xs text-slate-500">90-day daily availability</span>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] divide-y divide-slate-200 dark:divide-slate-800">
            {page.components.map((comp) => (
              <div key={comp.id} className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">{comp.name}</p>
                    <p className="text-xs text-slate-500">{comp.description}</p>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-mono-tabular text-xs text-slate-500">
                      {comp.uptime90d !== null ? `${comp.uptime90d.toFixed(2)}%` : 'Unknown'}
                    </span>
                    <MonitorStatusText status={comp.status} />
                  </div>
                </div>
                <div className="grid grid-cols-[repeat(30,minmax(0,1fr))] sm:grid-cols-[repeat(90,minmax(0,1fr))] gap-[2px]" aria-label={`${comp.name} 90 day uptime history`}>
                  {comp.dailyBars.map((bar) => (
                    <div
                      key={bar.date}
                      title={`${bar.date}: ${bar.status}`}
                      className={
                        bar.status === 'up'
                          ? 'h-6 rounded-[2px] bg-[#22C55E]/85'
                          : bar.status === 'degraded'
                          ? 'h-6 rounded-[2px] bg-[#F59E0B]'
                          : bar.status === 'down'
                          ? 'h-6 rounded-[2px] bg-[#EF4444]'
                          : 'h-6 rounded-[2px] bg-slate-200 dark:bg-slate-700/60'
                      }
                    />
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                  <span>90 days ago</span>
                  <span>Unobserved periods shown in slate</span>
                  <span>Today</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Active Incidents */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Active Incidents</h2>
          {activeIncidents.length === 0 ? (
            <p className="text-sm text-slate-500">No active incidents reported.</p>
          ) : (
            <div className="space-y-3">
              {activeIncidents.map((inc) => (
                <div key={inc.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {inc.monitorName} — {inc.title}
                    </h3>
                    <IncidentStatusText status={inc.status} />
                  </div>
                  <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
                    Started {formatIST(inc.startedAt)}
                  </p>
                  <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    {inc.updates.map((upd) => (
                      <div key={upd.id} className="text-xs text-slate-600 dark:text-slate-300">
                        <span className="font-medium capitalize">{upd.status}:</span> {upd.message}
                        <span className="block text-[11px] text-slate-400 mt-0.5">{formatIST(upd.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Planned Maintenance */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Planned Maintenance</h2>
          {DEMO_MAINTENANCE.map((mw) => (
            <div key={mw.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5 flex items-start gap-3">
              <Calendar className="w-4 h-4 text-cyan-600 dark:text-[#22D3EE] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{mw.title}</h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{mw.description}</p>
                <p className="mt-2 text-xs font-mono-tabular text-slate-500">
                  {formatIST(mw.startsAt)} — {formatIST(mw.endsAt)}
                </p>
              </div>
            </div>
          ))}
        </section>

        {/* Past Incidents */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Historical Incidents</h2>
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
            {resolvedIncidents.map((inc) => (
              <div key={inc.id} className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-slate-900 dark:text-white">
                    {inc.monitorName} — {inc.title}
                  </p>
                  <IncidentStatusText status={inc.status} />
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Resolved {formatIST(inc.resolvedAt)} · Duration {inc.durationMinutes} min
                </p>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
