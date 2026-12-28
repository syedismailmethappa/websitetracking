import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DEMO_MONITORS } from '../../lib/demoData';

export function AnalyticsPage() {
  const percentileData = DEMO_MONITORS.map((m) => {
    const base = m.avgResponseMs || 150;
    return {
      name: m.name.split(' ')[0],
      p50: Math.round(base * 0.85),
      p95: Math.round(base * 1.45),
      p99: Math.round(base * 2.1),
    };
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Analytics & Percentiles</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Unobserved windows are excluded from uptime percentages and reported separately as monitoring coverage.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-1">
          Response Latency Percentiles (p50 / p95 / p99)
        </h3>
        <p className="text-xs text-slate-500 mb-5">Milliseconds across monitored services</p>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={percentileData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} unit="ms" />
              <Tooltip contentStyle={{ backgroundColor: '#0D1424', borderColor: '#1E293B', borderRadius: 8, fontSize: 12, color: '#F1F5F9' }} />
              <Bar dataKey="p50" name="p50" fill="#22D3EE" radius={[3, 3, 0, 0]} />
              <Bar dataKey="p95" name="p95" fill="#6366F1" radius={[3, 3, 0, 0]} />
              <Bar dataKey="p99" name="p99" fill="#F59E0B" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1424]/70 text-slate-500">
            <tr>
              <th className="py-3 px-5 font-medium">Service</th>
              <th className="py-3 px-4 font-medium text-right">Uptime 24h</th>
              <th className="py-3 px-4 font-medium text-right">Uptime 7d</th>
              <th className="py-3 px-4 font-medium text-right">Uptime 30d</th>
              <th className="py-3 px-5 font-medium text-right">Monitoring Coverage</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {DEMO_MONITORS.map((m) => (
              <tr key={m.id}>
                <td className="py-3 px-5 font-medium text-slate-900 dark:text-slate-100">{m.name}</td>
                <td className="py-3 px-4 text-right font-mono-tabular">{m.uptime24h !== null ? `${m.uptime24h.toFixed(2)}%` : 'Unobserved'}</td>
                <td className="py-3 px-4 text-right font-mono-tabular">{m.uptime7d !== null ? `${m.uptime7d.toFixed(2)}%` : 'Unobserved'}</td>
                <td className="py-3 px-4 text-right font-mono-tabular">{m.uptime30d !== null ? `${m.uptime30d.toFixed(2)}%` : 'Unobserved'}</td>
                <td className="py-3 px-5 text-right font-mono-tabular text-cyan-700 dark:text-[#22D3EE]">{m.coveragePercent.toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
