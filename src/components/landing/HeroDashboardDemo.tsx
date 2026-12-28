import { useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DEMO_MONITORS, DEMO_RESPONSE_SERIES } from '../../lib/demoData';
import { MonitorStatusText } from '../common/StatusText';
import { cn } from '../../lib/utils';

type DemoSeriesKey = 'api' | 'website' | 'checkout';

const SERIES_OPTIONS: Array<{ key: DemoSeriesKey; label: string; color: string; avg: string }> = [
  { key: 'api', label: 'Payments REST API', color: '#6366F1', avg: '246 ms' },
  { key: 'website', label: 'Marketing Website', color: '#22D3EE', avg: '184 ms' },
  { key: 'checkout', label: 'Checkout Gateway', color: '#F59E0B', avg: '1,180 ms' },
];

export function HeroDashboardDemo() {
  const [selected, setSelected] = useState<DemoSeriesKey>('api');
  const activeOption = SERIES_OPTIONS.find((s) => s.key === selected) || SERIES_OPTIONS[0];

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] overflow-hidden shadow-xl shadow-slate-900/5 dark:shadow-black/30">
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-[#0D1424]/70">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <span className="font-semibold text-slate-900 dark:text-white">Interactive Demo</span>
          <span aria-hidden="true">·</span>
          <span className="text-slate-500 dark:text-slate-400">Demonstration data (not live telemetry)</span>
        </div>

        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800/80">
          {SERIES_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setSelected(opt.key)}
              className={cn(
                'px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap',
                selected === opt.key
                  ? 'bg-white dark:bg-[#111C30] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              )}
            >
              {opt.label.split(' ')[0]}
            </button>
          ))}
        </div>
      </div>

      <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 flex flex-col">
          <div className="flex items-baseline justify-between mb-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Response latency</p>
              <p className="text-2xl font-semibold font-mono-tabular text-slate-900 dark:text-white mt-0.5">
                {activeOption.avg}
              </p>
            </div>
            <p className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
              {activeOption.label} · 24h window
            </p>
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={DEMO_RESPONSE_SERIES} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="heroDemoGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={activeOption.color} stopOpacity={0.28} />
                    <stop offset="95%" stopColor={activeOption.color} stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.14)" vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#64748b', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  unit="ms"
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0D1424',
                    borderColor: '#1E293B',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey={selected}
                  stroke={activeOption.color}
                  strokeWidth={2}
                  fill="url(#heroDemoGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 pt-5 lg:pt-0 lg:pl-5 flex flex-col">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
            Monitored Services
          </p>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {DEMO_MONITORS.slice(0, 4).map((mon) => (
              <div key={mon.id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                    {mon.name}
                  </p>
                  <p className="text-[11px] font-mono-tabular text-slate-500">
                    HTTP {mon.lastStatusCode ?? '—'} · {mon.avgResponseMs ?? '—'} ms
                  </p>
                </div>
                <MonitorStatusText status={mon.status} />
              </div>
            ))}
          </div>
          <p className="mt-auto pt-3 text-[11px] text-slate-500">
            Sample records for demonstration. Connect Django to record real checks.
          </p>
        </div>
      </div>
    </div>
  );
}
