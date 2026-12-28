import { useState } from 'react';
import { Radio } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { DEMO_DNS_HISTORY, DEMO_DNS_RECORDS, DEMO_DOMAINS } from '../../lib/demoData';
import type { DNSRecordType } from '../../types';
import { formatISTShort } from '../../lib/utils';

const RECORD_TYPES: Array<'ALL' | DNSRecordType> = ['ALL', 'A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS'];

export function DnsMonitoringPage() {
  const { mode } = useAuth();
  const isLive = mode === 'live';
  const [typeFilter, setTypeFilter] = useState<'ALL' | DNSRecordType>('ALL');

  const records = DEMO_DNS_RECORDS.filter((r) => typeFilter === 'ALL' || r.recordType === typeFilter);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
          Domain & DNS Monitoring
        </h2>
        <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5">
          Track A, AAAA, CNAME, MX, TXT, and NS record diffs. Domain expiry displays strictly when RDAP data is verified.
        </p>
      </div>

      {isLive ? (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-8 text-center space-y-2">
          <Radio className="w-6 h-6 mx-auto text-[#10B981]" aria-hidden="true" />
          <p className="text-sm font-medium text-[#10241D] dark:text-[#F8FAFC]">
            Live domain expiry records are available in the SSL & Domain Expiry report
          </p>
          <p className="text-xs text-[#64748B] max-w-md mx-auto">
            Sample DNS records are hidden in live mode so only verified database records are reported. Download or preview the SSL & Domain Expiry report inside Reports & Analytics.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {DEMO_DOMAINS.map((dom) => (
              <div
                key={dom.domain}
                className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-mono-tabular font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                    {dom.domain}
                  </h3>
                  <span className="text-xs text-[#64748B]">
                    {dom.rdapAvailable ? 'RDAP verified' : 'RDAP unavailable'}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-4 text-xs">
                  <div>
                    <p className="text-[#64748B]">Registrar</p>
                    <p className="mt-0.5 text-[#10241D] dark:text-[#F8FAFC]">{dom.registrar || 'Unknown'}</p>
                  </div>
                  <div>
                    <p className="text-[#64748B]">Registration expiry</p>
                    <p className="mt-0.5 font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
                      {dom.expiryDate ? formatISTShort(dom.expiryDate) : 'Unknown'}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                Tracked DNS Records (Sample)
              </h3>
              <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-[#DDE7E3]/70 dark:bg-[#17232D]">
                {RECORD_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`px-2.5 py-1 rounded-md text-xs font-mono-tabular font-medium cursor-pointer transition-colors ${
                      typeFilter === t
                        ? 'bg-white dark:bg-[#111A22] text-[#10241D] dark:text-[#F8FAFC] shadow-xs'
                        : 'text-[#52645D] dark:text-[#94A3B8]'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#0B1218] text-[#64748B]">
                  <tr>
                    <th className="py-3 px-5 font-medium">Domain</th>
                    <th className="py-3 px-4 font-medium">Type</th>
                    <th className="py-3 px-4 font-medium">Value</th>
                    <th className="py-3 px-4 font-medium text-right">TTL</th>
                    <th className="py-3 px-5 font-medium text-right">Verified</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
                  {records.map((rec) => (
                    <tr key={rec.id} className="hover:bg-[#F4F7F6] dark:hover:bg-[#17232D]/50">
                      <td className="py-3 px-5 font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
                        {rec.domain}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular font-semibold text-[#047857] dark:text-[#10B981]">
                        {rec.recordType}
                      </td>
                      <td className="py-3 px-4 font-mono-tabular text-[#52645D] dark:text-[#94A3B8] break-all">
                        {rec.value}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-[#64748B]">{rec.ttl}s</td>
                      <td className="py-3 px-5 text-right font-mono-tabular text-[#64748B] whitespace-nowrap">
                        {formatISTShort(rec.lastVerifiedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
              DNS Change History (Sample)
            </h3>
            <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
              {DEMO_DNS_HISTORY.map((h) => (
                <div
                  key={h.id}
                  className="p-4 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="space-y-1">
                    <p className="font-medium text-[#10241D] dark:text-[#F8FAFC] font-mono-tabular">
                      {h.recordType} · {h.domain}
                    </p>
                    <p className="font-mono-tabular text-[#64748B] break-all">
                      {h.previousValue || 'None'} →{' '}
                      <span className="text-[#047857] dark:text-[#22C55E]">{h.newValue}</span>
                    </p>
                  </div>
                  <span className="font-mono-tabular text-[#64748B] whitespace-nowrap">
                    {formatISTShort(h.detectedAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
