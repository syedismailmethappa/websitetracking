import { Link } from 'react-router-dom';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { PublicFooter } from '../../components/layout/PublicFooter';

const COMPARISON = [
  { label: 'Monitors per workspace', free: '10', pro: '100 (configurable)' },
  { label: 'Minimum check interval', free: '5 minutes', pro: '5 minutes' },
  { label: 'Detailed check retention', free: '7 days', pro: '90 days' },
  { label: 'Public status pages', free: '1 page', pro: '5 pages' },
  { label: 'SSL expiry alerts (30/14/7/1d)', free: 'Included', pro: 'Included' },
  { label: 'DNS change history', free: 'Basic', pro: 'Full history' },
  { label: 'Analytics & percentiles', free: 'Standard', pro: 'Advanced (p50/p95/p99)' },
  { label: 'Team management & RBAC', free: 'Owner only', pro: 'Owner, Admin, Member, Viewer' },
  { label: 'AI Troubleshooting quota', free: '20 / month', pro: '300 / month' },
];

export function PricingPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7F6] dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]">
      <PublicHeader />
      <main className="flex-1 max-w-[1120px] w-full mx-auto px-5 py-16 lg:py-20">
        <div className="max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC]">
            Plan limits & quota matrix
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[#52645D] dark:text-[#94A3B8]">
            Website Pulse Check enforces plan limits server-side inside Django. No payment gateway or simulated billing is active; Pro tier toggles are available only in development settings.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-6">
            <p className="text-xs text-[#64748B]">For personal projects</p>
            <h2 className="mt-1 text-2xl font-semibold text-[#10241D] dark:text-[#F8FAFC]">Free Plan</h2>
            <p className="mt-2 text-3xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">$0</p>
            <p className="mt-1 text-xs text-[#64748B]">Compatible with Neon, Render, and Cloudflare free tiers</p>
            <Link
              to="/register"
              className="mt-6 inline-flex w-full justify-center py-2.5 px-4 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-semibold hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors"
            >
              Get started free
            </Link>
          </div>

          <div className="rounded-xl border border-[#047857]/40 dark:border-[#10B981]/40 bg-white dark:bg-[#111A22] p-6">
            <p className="text-xs text-[#047857] dark:text-[#10B981]">For scaling operations</p>
            <h2 className="mt-1 text-2xl font-semibold text-[#10241D] dark:text-[#F8FAFC]">Pro Plan</h2>
            <p className="mt-2 text-3xl font-semibold text-[#10241D] dark:text-[#F8FAFC]">Custom / Dev Toggle</p>
            <p className="mt-1 text-xs text-[#64748B]">Billing integration deferred — no charges processed</p>
            <Link
              to="/app/settings"
              className="mt-6 inline-flex w-full justify-center py-2.5 px-4 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-semibold transition-colors"
            >
              View plan settings
            </Link>
          </div>
        </div>

        <div className="mt-12 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#0B1218]">
              <tr>
                <th className="py-3.5 px-5 font-medium text-[#52645D] dark:text-[#94A3B8]">Capability</th>
                <th className="py-3.5 px-5 font-medium text-[#52645D] dark:text-[#94A3B8]">Free</th>
                <th className="py-3.5 px-5 font-medium text-[#10241D] dark:text-[#F8FAFC]">Pro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE7E3]/70 dark:divide-[#1D2B35]">
              {COMPARISON.map((row) => (
                <tr key={row.label}>
                  <td className="py-3 px-5 text-[#10241D] dark:text-[#F8FAFC]">{row.label}</td>
                  <td className="py-3 px-5 font-mono-tabular text-xs text-[#52645D] dark:text-[#94A3B8]">{row.free}</td>
                  <td className="py-3 px-5 font-mono-tabular text-xs font-semibold text-[#047857] dark:text-[#10B981]">{row.pro}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
