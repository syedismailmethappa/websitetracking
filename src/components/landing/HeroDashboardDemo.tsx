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
  { key: 'api', label: 'Payments REST API', color: '#10B981', avg: '246 ms' },
  { key: 'website', label: 'Marketing Website', color: '#38BDF8', avg: '184 ms' },
  { key: 'checkout', label: 'Checkout Gateway', color: '#F59E0B', avg: '1,180 ms' },
];

export function HeroDashboardDemo() {
  const [selected, setSelected] = useState<DemoSeriesKey>('api');
  const activeOption = SERIES_OPTIONS.find((s) => s.key === selected) || SERIES_OPTIONS[0];

  return (
    <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-hidden shadow-lg shadow-black/5 dark:shadow-black/30">
      <div className="px-5 py-3 border-b border-[#DDE7E3] dark:border-[#1D2B35] flex flex-wrap items-center justify-between gap-3 bg-[#F4F7F6] dark:bg-[#0B1218]">
        <div className="flex items-center gap-2 text-xs text-[#52645D] dark:text-[#94A3B8]">
          <span className="font-semibold text-[#10241D] dark:text-[#F8FAFC]">Dashboard Preview</span>
          <span aria-hidden="true">·</span>
          <span>Demonstration data (not live telemetry)</span>
        </div>

        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#DDE7E3]/70 dark:bg-[#17232D]">
          {SERIES_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setSelected(opt.key)}
              className={cn(
                'px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap',
                selected === opt.key
                  ? 'bg-white dark:bg-[#111A22] text-[#10241D] dark:text-[#F8FAFC] shadow-xs'
                  : 'text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC]'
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
              <p className="text-xs text-[#52645D] dark:text-[#94A3B8]">Response latency</p>
              <p className="text-2xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-0.5">
                {activeOption.avg}
              </p>
            </div>
            <p className="text-xs font-mono-tabular text-[#64748B]">
              {activeOption.label} · 24h sample
            </p>
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={DEMO_RESPONSE_SERIES} margin={{ top: 6, right: 6, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="heroDemoEmeraldGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={activeOption.color} stopOpacity={0.22} />
                    <stop offset="95%" stopColor={activeOption.color} stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(100, 116, 139, 0.16)" vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{ fill: '#64748B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  unit="ms"
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B1218',
                    borderColor: '#1D2B35',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F8FAFC',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey={selected}
                  stroke={activeOption.color}
                  strokeWidth={2}
                  fill="url(#heroDemoEmeraldGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-[#DDE7E3] dark:border-[#1D2B35] pt-5 lg:pt-0 lg:pl-5 flex flex-col">
          <p className="text-xs font-semibold text-[#52645D] dark:text-[#94A3B8] mb-3">
            Sample Services
          </p>
          <div className="divide-y divide-[#DDE7E3]/70 dark:divide-[#1D2B35]">
            {DEMO_MONITORS.slice(0, 4).map((mon) => (
              <div key={mon.id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#10241D] dark:text-[#F8FAFC] truncate">
                    {mon.name}
                  </p>
                  <p className="text-[11px] font-mono-tabular text-[#64748B]">
                    HTTP {mon.lastStatusCode ?? '—'} · {mon.avgResponseMs ?? '—'} ms
                  </p>
                </div>
                <MonitorStatusText status={mon.status} />
              </div>
            ))}
          </div>
          <p className="mt-auto pt-3 text-[11px] text-[#64748B]">
            Clearly labeled demo records. Sign in to inspect real database telemetry.
          </p>
        </div>
      </div>
    </div>
  );
}
