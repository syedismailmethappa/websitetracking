import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  HelpCircle,
  Moon,
  Sun,
  Wrench,
  XCircle,
} from 'lucide-react';
import { BrandMark } from '../common/BrandMark';
import { IncidentStatusText } from '../common/StatusText';
import {
  getOverallStatusMeta,
  sanitizeHexColor,
  sanitizeLogoUrl,
} from '../../lib/statusPages';
import { formatDuration, formatIST } from '../../lib/utils';
import type { PublicComponentStatus, PublicStatusComponent, PublicStatusPayload } from '../../types';

function ComponentStatusLabel({ status }: { status: PublicComponentStatus }) {
  switch (status) {
    case 'operational':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-[#22C55E] whitespace-nowrap shrink-0">
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          Operational
        </span>
      );
    case 'degraded':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-[#F59E0B] whitespace-nowrap shrink-0">
          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          Degraded
        </span>
      );
    case 'major_outage':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-[#EF4444] whitespace-nowrap shrink-0">
          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
          Major Outage
        </span>
      );
    case 'maintenance':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-700 dark:text-[#22D3EE] whitespace-nowrap shrink-0">
          <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
          Maintenance
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap shrink-0">
          <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
          Insufficient Data
        </span>
      );
  }
}

interface PublicStatusViewProps {
  payload: PublicStatusPayload;
  isPreviewBanner?: boolean;
  previewNotice?: string;
  onToggleTheme?: () => void;
  currentTheme?: 'dark' | 'light';
}

export function PublicStatusView({
  payload,
  isPreviewBanner = false,
  previewNotice,
  onToggleTheme,
  currentTheme,
}: PublicStatusViewProps) {
  const [range, setRange] = useState<'30d' | '90d'>('90d');
  const [logoError, setLogoError] = useState(false);

  const safeAccent = sanitizeHexColor(payload.accentColor, '#6366F1');
  const safeLogoUrl = sanitizeLogoUrl(payload.logoUrl);
  const overall = getOverallStatusMeta(payload.overallStatus);

  const bannerClasses =
    overall.tone === 'operational'
      ? 'border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
      : overall.tone === 'degraded'
      ? 'border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200'
      : overall.tone === 'partial' || overall.tone === 'major'
      ? 'border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-900 dark:text-red-200'
      : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/70 text-slate-800 dark:text-slate-200';

  const BannerIcon =
    overall.tone === 'operational'
      ? CheckCircle2
      : overall.tone === 'degraded'
      ? AlertTriangle
      : overall.tone === 'partial' || overall.tone === 'major'
      ? XCircle
      : HelpCircle;

  const grouped = useMemo(() => {
    const map = new Map<string, PublicStatusComponent[]>();
    for (const comp of payload.components) {
      const g = comp.groupName || 'Core Services';
      const arr = map.get(g) ?? [];
      arr.push(comp);
      map.set(g, arr);
    }
    return Array.from(map.entries()).map(([groupName, items]) => ({
      groupName,
      items: items.sort((a, b) => a.sortOrder - b.sortOrder),
    }));
  }, [payload.components]);

  return (
    <div className="min-h-full bg-slate-50 dark:bg-[#080D17] text-slate-900 dark:text-slate-100">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1424]">
        <div className="max-w-4xl mx-auto px-5 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            {safeLogoUrl && !logoError ? (
              <img
                src={safeLogoUrl}
                alt={`${payload.logoLabel} logo`}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-7 h-7 rounded-md object-contain shrink-0"
              />
            ) : (
              <BrandMark className="w-6 h-6 shrink-0" />
            )}
            <span className="font-semibold text-sm sm:text-base truncate whitespace-nowrap">
              {payload.logoLabel || payload.title}
            </span>
          </div>
          <div className="flex items-center gap-4 shrink-0">
            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label="Toggle color theme"
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {currentTheme === 'dark' ? (
                  <Sun className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            )}
            <span className="text-xs text-slate-500 whitespace-nowrap hidden sm:inline">
              Powered by PulseWatch AI
            </span>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-5 py-8 sm:py-10 space-y-8">
        {isPreviewBanner && previewNotice && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
            {previewNotice}
          </div>
        )}

        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
                {payload.title}
              </h1>
              {payload.description && (
                <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
                  {payload.description}
                </p>
              )}
            </div>
            <p className="text-xs font-mono-tabular text-slate-500 whitespace-nowrap">
              Last updated: {payload.lastUpdatedIst}
            </p>
          </div>

          <div
            className={`rounded-xl border p-5 flex items-start gap-3 ${bannerClasses}`}
            style={{ borderTopColor: safeAccent, borderTopWidth: 2 }}
          >
            <BannerIcon className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-base sm:text-lg font-semibold">{overall.label}</h2>
              <p className="text-sm opacity-90 mt-0.5">{overall.description}</p>
            </div>
          </div>
        </div>

        {/* Service Components */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Service Availability
            </h2>
            <div
              className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800"
              role="group"
              aria-label="Uptime history range"
            >
              <button
                type="button"
                onClick={() => setRange('30d')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  range === '30d'
                    ? 'bg-white dark:bg-[#111C30] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                30 days
              </button>
              <button
                type="button"
                onClick={() => setRange('90d')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  range === '90d'
                    ? 'bg-white dark:bg-[#111C30] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                90 days
              </button>
            </div>
          </div>

          {grouped.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-8 text-center text-sm text-slate-500">
              No public services have been added to this status page yet.
            </div>
          ) : (
            <div className="space-y-5">
              {grouped.map((group) => (
                <div
                  key={group.groupName}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] divide-y divide-slate-200 dark:divide-slate-800"
                >
                  <div className="px-5 py-3 flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <span>{group.groupName}</span>
                    <span className="font-normal text-slate-500">
                      {range === '30d' ? '30-day window' : '90-day window'}
                    </span>
                  </div>

                  {group.items.map((comp) => {
                    const uptimeVal = range === '30d' ? comp.uptime30d : comp.uptime90d;
                    const coverageVal = range === '30d' ? comp.coverage30d : comp.coverage90d;
                    const bars =
                      range === '30d'
                        ? comp.dailyBars90d.slice(-30)
                        : comp.dailyBars90d.slice(-90);
                    const gridClass =
                      range === '30d'
                        ? 'grid-cols-[repeat(30,minmax(0,1fr))]'
                        : 'grid-cols-[repeat(30,minmax(0,1fr))] sm:grid-cols-[repeat(90,minmax(0,1fr))]';

                    return (
                      <div key={comp.id} className="p-5 space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 dark:text-white">
                              {comp.name}
                            </p>
                            {comp.description && (
                              <p className="text-xs text-slate-500 mt-0.5">{comp.description}</p>
                            )}
                          </div>
                          <ComponentStatusLabel status={comp.status} />
                        </div>

                        <div
                          className={`grid ${gridClass} gap-[2px]`}
                          aria-label={`${comp.name} ${range} uptime history`}
                        >
                          {bars.map((bar) => {
                            const label =
                              bar.status === 'unknown'
                                ? `${bar.date}: No monitoring data recorded`
                                : `${bar.date}: ${bar.uptimePercent !== null ? `${bar.uptimePercent.toFixed(2)}%` : bar.status} (${bar.checks} check${bar.checks === 1 ? '' : 's'})`;
                            return (
                              <div
                                key={bar.date}
                                title={label}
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
                            );
                          })}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono-tabular">
                          <span>{range === '30d' ? '30 days ago' : '90 days ago'}</span>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span>
                              Uptime:{' '}
                              {uptimeVal !== null ? `${uptimeVal.toFixed(2)}%` : 'Insufficient data'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Coverage: {coverageVal.toFixed(1)}%</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Response:{' '}
                              {comp.avgResponseMs !== null
                                ? `${Math.round(comp.avgResponseMs)} ms`
                                : 'N/A'}
                            </span>
                          </div>
                          <span>Today</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
              <p className="text-[11px] text-slate-500">
                Gray bars indicate days with no recorded checks. Unobserved periods are excluded from uptime percentages and never assumed operational.
              </p>
            </div>
          )}
        </section>

        {/* Active Incidents */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Active Incidents
          </h2>
          {payload.activeIncidents.length === 0 ? (
            <p className="text-sm text-slate-500">No active incidents reported.</p>
          ) : (
            <div className="space-y-3">
              {payload.activeIncidents.map((inc) => (
                <div
                  key={inc.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs text-slate-500">
                        {inc.componentName} · <span className="capitalize">{inc.severity}</span>
                      </p>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                        {inc.title}
                      </h3>
                    </div>
                    <IncidentStatusText status={inc.status} />
                  </div>
                  {inc.summary && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {inc.summary}
                    </p>
                  )}
                  <p className="text-[11px] font-mono-tabular text-slate-500">
                    Started {formatIST(inc.startedAt)}
                  </p>
                  {inc.updates.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                      {inc.updates.map((upd) => (
                        <div key={upd.id} className="text-xs text-slate-700 dark:text-slate-300">
                          <span className="font-semibold capitalize">{upd.status}:</span>{' '}
                          {upd.message}
                          <span className="block text-[11px] font-mono-tabular text-slate-400 mt-0.5">
                            {formatIST(upd.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Scheduled Maintenance */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Scheduled Maintenance
          </h2>
          {payload.maintenanceWindows.length === 0 ? (
            <p className="text-sm text-slate-500">No upcoming or recent maintenance scheduled.</p>
          ) : (
            <div className="space-y-3">
              {payload.maintenanceWindows.map((mw) => (
                <div
                  key={mw.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5 flex items-start gap-3"
                >
                  <Calendar
                    className="w-4 h-4 shrink-0 mt-0.5"
                    style={{ color: safeAccent }}
                    aria-hidden="true"
                  />
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {mw.title}
                      </h3>
                      <span className="text-[11px] text-slate-500 capitalize">· {mw.status}</span>
                    </div>
                    {mw.description && (
                      <p className="text-xs text-slate-600 dark:text-slate-400">{mw.description}</p>
                    )}
                    <p className="text-[11px] font-mono-tabular text-slate-500">
                      {formatIST(mw.startsAt)} — {formatIST(mw.endsAt)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Resolved Incident History */}
        <section className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Recent Incident History
          </h2>
          {payload.resolvedIncidents.length === 0 ? (
            <p className="text-sm text-slate-500">No resolved public incidents in recent history.</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
              {payload.resolvedIncidents.map((inc) => (
                <div key={inc.id} className="py-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      {inc.componentName} — {inc.title}
                    </p>
                    <IncidentStatusText status={inc.status} />
                  </div>
                  {inc.summary && (
                    <p className="text-xs text-slate-600 dark:text-slate-400">{inc.summary}</p>
                  )}
                  <p className="text-[11px] font-mono-tabular text-slate-500">
                    Resolved {formatIST(inc.resolvedAt)} · Duration{' '}
                    {formatDuration(inc.durationMinutes)}
                  </p>
                  {inc.updates.length > 0 && (
                    <div className="pt-1.5 space-y-1">
                      {inc.updates.map((upd) => (
                        <p key={upd.id} className="text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-medium capitalize">{upd.status}:</span>{' '}
                          {upd.message}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
