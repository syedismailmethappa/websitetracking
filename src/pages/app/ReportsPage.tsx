import { Download, Printer } from 'lucide-react';
import { DEMO_INCIDENTS, DEMO_MONITORS } from '../../lib/demoData';
import { exportToCSV, formatDuration, formatIST } from '../../lib/utils';

export function ReportsPage() {
  const downloadCsv = (period: 'daily' | 'weekly' | 'monthly') => {
    exportToCSV(
      `pulsewatch-${period}-report.csv`,
      ['Monitor', 'Type', 'URL', 'Status', 'Uptime 24h %', 'Uptime 7d %', 'Uptime 30d %', 'Coverage %', 'Avg Latency ms', 'Last Checked IST'],
      DEMO_MONITORS.map((m) => [
        m.name,
        m.type,
        m.url,
        m.status,
        m.uptime24h ?? 'Unobserved',
        m.uptime7d ?? 'Unobserved',
        m.uptime30d ?? 'Unobserved',
        m.coveragePercent,
        m.avgResponseMs ?? '',
        formatIST(m.lastCheckedAt),
      ])
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Reports & Exports</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Export daily uptime, weekly performance, and monthly availability summaries as CSV or printable PDF.
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          Export PDF (Print)
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { key: 'daily' as const, title: 'Daily Uptime Report', desc: '24-hour status summary, latency averages, and check counts.' },
          { key: 'weekly' as const, title: 'Weekly Performance Report', desc: '7-day availability, degraded events, and SLA tracking.' },
          { key: 'monthly' as const, title: 'Monthly Availability Report', desc: '30-day uptime with unobserved coverage disclosed separately.' },
        ].map((rep) => (
          <div key={rep.key} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5 flex flex-col">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{rep.title}</h3>
            <p className="mt-1.5 text-xs text-slate-500 flex-1">{rep.desc}</p>
            <button
              type="button"
              onClick={() => downloadCsv(rep.key)}
              className="mt-4 inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-[#6366F1] hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download CSV
            </button>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] overflow-x-auto">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Incident Resolution Summary</h3>
        </div>
        <table className="w-full text-xs text-left">
          <thead className="border-b border-slate-100 dark:border-slate-800 text-slate-500">
            <tr>
              <th className="py-2.5 px-5 font-medium">Incident</th>
              <th className="py-2.5 px-4 font-medium">Monitor</th>
              <th className="py-2.5 px-4 font-medium">Status</th>
              <th className="py-2.5 px-4 font-medium text-right">Duration</th>
              <th className="py-2.5 px-5 font-medium text-right">Started (IST)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {DEMO_INCIDENTS.map((inc) => (
              <tr key={inc.id}>
                <td className="py-3 px-5 font-medium text-slate-900 dark:text-slate-100">{inc.title}</td>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{inc.monitorName}</td>
                <td className="py-3 px-4 capitalize text-slate-600 dark:text-slate-300">{inc.status}</td>
                <td className="py-3 px-4 text-right font-mono-tabular">{formatDuration(inc.durationMinutes)}</td>
                <td className="py-3 px-5 text-right font-mono-tabular text-slate-500">{formatIST(inc.startedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
