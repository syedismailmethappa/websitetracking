import { useState } from 'react';
import { Calendar } from 'lucide-react';
import { DEMO_INCIDENTS, DEMO_MAINTENANCE } from '../../lib/demoData';
import type { IncidentStatus } from '../../types';
import { IncidentStatusText } from '../../components/common/StatusText';
import { formatDuration, formatIST } from '../../lib/utils';

export function IncidentsPage() {
  const [filter, setFilter] = useState<'all' | 'active' | IncidentStatus>('all');

  const filtered = DEMO_INCIDENTS.filter((inc) => {
    if (filter === 'all') return true;
    if (filter === 'active') return inc.status !== 'resolved';
    return inc.status === filter;
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Incidents & Maintenance</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Duplicate open incidents are prevented server-side. Recovery checks auto-resolve incidents cleanly.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 w-fit">
        {(['all', 'active', 'investigating', 'identified', 'monitoring', 'resolved'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize cursor-pointer transition-colors ${
              filter === tab
                ? 'bg-white dark:bg-[#111C30] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      <div className="space-y-4">
        {filtered.map((inc) => (
          <div key={inc.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono-tabular uppercase">{inc.id}</span>
                  <span aria-hidden="true">·</span>
                  <span>{inc.monitorName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{inc.severity}</span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white mt-1">{inc.title}</h3>
              </div>
              <IncidentStatusText status={inc.status} />
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{inc.errorDetails}</p>

            <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] font-mono-tabular text-slate-500">
              <span>Started: {formatIST(inc.startedAt)}</span>
              <span>Duration: {formatDuration(inc.durationMinutes)}</span>
              {inc.resolvedAt && <span>Resolved: {formatIST(inc.resolvedAt)}</span>}
            </div>

            {inc.resolutionNotes && (
              <p className="text-xs text-emerald-700 dark:text-emerald-300 border-t border-slate-100 dark:border-slate-800 pt-3">
                Resolution note: {inc.resolutionNotes}
              </p>
            )}

            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
              {inc.updates.map((upd) => (
                <div key={upd.id} className="text-xs flex flex-wrap justify-between gap-2">
                  <span className="text-slate-700 dark:text-slate-300">
                    <span className="font-medium capitalize">{upd.status}:</span> {upd.message}
                  </span>
                  <span className="font-mono-tabular text-[11px] text-slate-400">
                    {upd.createdBy} · {formatIST(upd.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Planned Maintenance */}
      <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Planned Maintenance Windows</h3>
        {DEMO_MAINTENANCE.map((mw) => (
          <div key={mw.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5 flex items-start gap-3">
            <Calendar className="w-4 h-4 text-cyan-600 dark:text-[#22D3EE] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{mw.title}</p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{mw.description}</p>
              <p className="text-xs font-mono-tabular text-slate-500 mt-2">
                {formatIST(mw.startsAt)} — {formatIST(mw.endsAt)} · Status: {mw.status}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
