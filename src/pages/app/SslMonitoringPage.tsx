import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { DEMO_SSL_CERTS } from '../../lib/demoData';
import { formatISTShort } from '../../lib/utils';

export function SslMonitoringPage() {
  const { mode } = useAuth();
  const isLive = mode === 'live';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
          SSL Certificate Monitoring
        </h2>
        <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5">
          Strict TLS verification is always enforced. Expiry warnings trigger at 30, 14, 7, and 1 day remaining.
        </p>
      </div>

      {isLive ? (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-8 text-center space-y-2">
          <ShieldAlert className="w-6 h-6 mx-auto text-[#10B981]" aria-hidden="true" />
          <p className="text-sm font-medium text-[#10241D] dark:text-[#F8FAFC]">
            Live SSL certificate expiry warnings are included in Reports & Analytics
          </p>
          <p className="text-xs text-[#64748B] max-w-md mx-auto">
            Connect or run checks on HTTPS monitors to collect live certificate validity data. Export the SSL & Domain Expiry report inside Reports & Analytics for full certificate tables.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Total Certificates', value: DEMO_SSL_CERTS.length },
              { label: 'Expiring ≤ 30 days', value: DEMO_SSL_CERTS.filter((c) => c.daysRemaining <= 30).length },
              { label: 'Critical ≤ 7 days', value: DEMO_SSL_CERTS.filter((c) => c.daysRemaining <= 7).length },
              { label: 'Hostname Mismatches', value: DEMO_SSL_CERTS.filter((c) => !c.hostnameMatch).length },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4"
              >
                <p className="text-xs text-[#64748B]">{stat.label}</p>
                <p className="mt-1.5 text-2xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#0B1218] text-[#64748B]">
                <tr>
                  <th className="py-3 px-5 font-medium">Hostname</th>
                  <th className="py-3 px-4 font-medium">Issuer</th>
                  <th className="py-3 px-4 font-medium text-right">Days Left</th>
                  <th className="py-3 px-4 font-medium">Alert Tier</th>
                  <th className="py-3 px-4 font-medium">Hostname Match</th>
                  <th className="py-3 px-5 font-medium text-right">Expires (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
                {DEMO_SSL_CERTS.map((cert) => {
                  const severityCls =
                    cert.daysRemaining <= 1
                      ? 'text-red-600 dark:text-[#EF4444]'
                      : cert.daysRemaining <= 7
                      ? 'text-amber-600 dark:text-[#F59E0B]'
                      : cert.daysRemaining <= 14
                      ? 'text-sky-600 dark:text-[#38BDF8]'
                      : 'text-[#047857] dark:text-[#22C55E]';
                  return (
                    <tr key={cert.id} className="hover:bg-[#F4F7F6] dark:hover:bg-[#17232D]/50">
                      <td className="py-3.5 px-5 font-mono-tabular font-medium text-[#10241D] dark:text-[#F8FAFC]">
                        {cert.hostname}
                      </td>
                      <td className="py-3.5 px-4 text-[#52645D] dark:text-[#94A3B8]">{cert.issuer}</td>
                      <td className={`py-3.5 px-4 text-right font-mono-tabular font-semibold ${severityCls}`}>
                        {cert.daysRemaining}d
                      </td>
                      <td className="py-3.5 px-4">
                        {cert.alertThresholdTriggered ? (
                          <span className={`inline-flex items-center gap-1 font-medium ${severityCls}`}>
                            {cert.daysRemaining <= 1 ? (
                              <ShieldAlert className="w-3.5 h-3.5" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5" />
                            )}
                            {cert.alertThresholdTriggered}d warning
                          </span>
                        ) : (
                          <span className="text-[#64748B]">Healthy</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        {cert.hostnameMatch ? (
                          <span className="inline-flex items-center gap-1 text-[#047857] dark:text-[#22C55E]">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                          </span>
                        ) : (
                          <span className="text-red-600 dark:text-[#EF4444]">Mismatch</span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right font-mono-tabular text-[#64748B] whitespace-nowrap">
                        {formatISTShort(cert.validTo)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
