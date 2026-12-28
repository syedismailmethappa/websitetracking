import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { DEMO_SSL_CERTS } from '../../lib/demoData';
import { formatISTShort } from '../../lib/utils';

export function SslMonitoringPage() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">SSL Certificate Monitoring</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Strict TLS verification is always enforced. Alerts trigger at 30, 14, 7, and 1 day remaining.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        {[
          { label: 'Total Certificates', value: DEMO_SSL_CERTS.length },
          { label: 'Expiring ≤ 30 days', value: DEMO_SSL_CERTS.filter((c) => c.daysRemaining <= 30).length },
          { label: 'Critical ≤ 7 days', value: DEMO_SSL_CERTS.filter((c) => c.daysRemaining <= 7).length },
          { label: 'Hostname Mismatches', value: DEMO_SSL_CERTS.filter((c) => !c.hostnameMatch).length },
        ].map((stat) => (
          <div key={stat.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-4">
            <p className="text-xs text-slate-500">{stat.label}</p>
            <p className="mt-1.5 text-2xl font-semibold font-mono-tabular text-slate-900 dark:text-white">{stat.value}</p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1424]/70 text-slate-500">
            <tr>
              <th className="py-3 px-5 font-medium">Hostname</th>
              <th className="py-3 px-4 font-medium">Issuer</th>
              <th className="py-3 px-4 font-medium text-right">Days Left</th>
              <th className="py-3 px-4 font-medium">Alert Tier</th>
              <th className="py-3 px-4 font-medium">Hostname Match</th>
              <th className="py-3 px-5 font-medium text-right">Expires (IST)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {DEMO_SSL_CERTS.map((cert) => {
              const severityCls =
                cert.daysRemaining <= 1
                  ? 'text-red-600 dark:text-[#EF4444]'
                  : cert.daysRemaining <= 7
                  ? 'text-amber-600 dark:text-[#F59E0B]'
                  : cert.daysRemaining <= 14
                  ? 'text-cyan-600 dark:text-[#22D3EE]'
                  : 'text-emerald-600 dark:text-[#22C55E]';
              return (
                <tr key={cert.id}>
                  <td className="py-3.5 px-5 font-mono-tabular font-medium text-slate-900 dark:text-slate-100">
                    {cert.hostname}
                  </td>
                  <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">{cert.issuer}</td>
                  <td className={`py-3.5 px-4 text-right font-mono-tabular font-semibold ${severityCls}`}>
                    {cert.daysRemaining}d
                  </td>
                  <td className="py-3.5 px-4">
                    {cert.alertThresholdTriggered ? (
                      <span className={`inline-flex items-center gap-1 font-medium ${severityCls}`}>
                        {cert.daysRemaining <= 1 ? <ShieldAlert className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                        {cert.alertThresholdTriggered}d warning
                      </span>
                    ) : (
                      <span className="text-slate-500">Healthy</span>
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    {cert.hostnameMatch ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-[#22C55E]">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                      </span>
                    ) : (
                      <span className="text-red-600 dark:text-[#EF4444]">Mismatch</span>
                    )}
                  </td>
                  <td className="py-3.5 px-5 text-right font-mono-tabular text-slate-500 whitespace-nowrap">
                    {formatISTShort(cert.validTo)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
