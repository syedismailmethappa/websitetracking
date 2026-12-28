import { useState } from 'react';
import { DEMO_DNS_HISTORY, DEMO_DNS_RECORDS, DEMO_DOMAINS } from '../../lib/demoData';
import type { DNSRecordType } from '../../types';
import { formatISTShort } from '../../lib/utils';

const RECORD_TYPES: Array<'ALL' | DNSRecordType> = ['ALL', 'A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'];

export function DnsMonitoringPage() {
  const [typeFilter, setTypeFilter] = useState<'ALL' | DNSRecordType>('ALL');

  const records = DEMO_DNS_RECORDS.filter((r) => typeFilter === 'ALL' || r.recordType === typeFilter);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Domain & DNS Monitoring</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Track A, AAAA, CNAME, MX, TXT, and NS record diffs. Domain expiry displays strictly when RDAP data is verified.
        </p>
      </div>

      {/* RDAP Domain Expiry */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {DEMO_DOMAINS.map((dom) => (
          <div key={dom.domain} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-mono-tabular font-semibold text-slate-900 dark:text-white">{dom.domain}</h3>
              <span className="text-xs text-slate-500">
                {dom.rdapAvailable ? 'RDAP verified' : 'RDAP unavailable'}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-4 text-xs">
              <div>
                <p className="text-slate-500">Registrar</p>
                <p className="mt-0.5 text-slate-800 dark:text-slate-200">{dom.registrar || 'Unknown'}</p>
              </div>
              <div>
                <p className="text-slate-500">Registration expiry</p>
                <p className="mt-0.5 font-mono-tabular text-slate-800 dark:text-slate-200">
                  {dom.expiryDate ? formatISTShort(dom.expiryDate) : 'Unknown'}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Current DNS Records */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Tracked DNS Records</h3>
          <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800">
            {RECORD_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`px-2.5 py-1 rounded-md text-xs font-mono-tabular font-medium cursor-pointer transition-colors ${
                  typeFilter === t
                    ? 'bg-white dark:bg-[#111C30] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1424]/70 text-slate-500">
              <tr>
                <th className="py-3 px-5 font-medium">Domain</th>
                <th className="py-3 px-4 font-medium">Type</th>
                <th className="py-3 px-4 font-medium">Value</th>
                <th className="py-3 px-4 font-medium text-right">TTL</th>
                <th className="py-3 px-5 font-medium text-right">Verified</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {records.map((rec) => (
                <tr key={rec.id}>
                  <td className="py-3 px-5 font-mono-tabular text-slate-900 dark:text-slate-100">{rec.domain}</td>
                  <td className="py-3 px-4 font-mono-tabular font-semibold text-indigo-600 dark:text-[#22D3EE]">{rec.recordType}</td>
                  <td className="py-3 px-4 font-mono-tabular text-slate-600 dark:text-slate-300 break-all">{rec.value}</td>
                  <td className="py-3 px-4 text-right font-mono-tabular text-slate-500">{rec.ttl}s</td>
                  <td className="py-3 px-5 text-right font-mono-tabular text-slate-500 whitespace-nowrap">
                    {formatISTShort(rec.lastVerifiedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* DNS History */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">DNS Change History</h3>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] divide-y divide-slate-100 dark:divide-slate-800">
          {DEMO_DNS_HISTORY.map((h) => (
            <div key={h.id} className="p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-1">
                <p className="font-medium text-slate-900 dark:text-white font-mono-tabular">
                  {h.recordType} · {h.domain}
                </p>
                <p className="font-mono-tabular text-slate-500 break-all">
                  {h.previousValue || 'None'} → <span className="text-emerald-600 dark:text-[#22C55E]">{h.newValue}</span>
                </p>
              </div>
              <span className="font-mono-tabular text-slate-400 whitespace-nowrap">{formatISTShort(h.detectedAt)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
