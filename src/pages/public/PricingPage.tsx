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
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#080D17] text-slate-900 dark:text-slate-100">
      <PublicHeader />
      <main className="flex-1 max-w-[1120px] w-full mx-auto px-5 py-16 lg:py-20">
        <div className="max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Plan limits & quota matrix
          </h1>
          <p className="mt-3 text-sm sm:text-base text-slate-600 dark:text-slate-400">
            PulseWatch AI enforces plan limits server-side inside Django. No payment gateway or simulated billing is active yet; Pro tier toggles are available only in development settings.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-6">
            <p className="text-xs text-slate-500">For personal projects</p>
            <h2 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-white">Free Plan</h2>
            <p className="mt-2 text-3xl font-semibold font-mono-tabular text-slate-900 dark:text-white">$0</p>
            <p className="mt-1 text-xs text-slate-500">Compatible with Neon, Render, and Cloudflare free tiers</p>
            <Link
              to="/register"
              className="mt-6 inline-flex w-full justify-center py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Get started free
            </Link>
          </div>

          <div className="rounded-xl border border-indigo-500/40 bg-white dark:bg-[#111C30] p-6">
            <p className="text-xs text-indigo-600 dark:text-[#22D3EE]">For scaling operations</p>
            <h2 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-white">Pro Plan</h2>
            <p className="mt-2 text-3xl font-semibold text-slate-900 dark:text-white">Custom / Dev Toggle</p>
            <p className="mt-1 text-xs text-slate-500">Billing integration deferred — no charges processed</p>
            <Link
              to="/app/settings"
              className="mt-6 inline-flex w-full justify-center py-2.5 px-4 rounded-lg bg-[#6366F1] hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
            >
              View plan settings
            </Link>
          </div>
        </div>

        <div className="mt-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1424]">
              <tr>
                <th className="py-3.5 px-5 font-medium text-slate-600 dark:text-slate-300">Capability</th>
                <th className="py-3.5 px-5 font-medium text-slate-600 dark:text-slate-300">Free</th>
                <th className="py-3.5 px-5 font-medium text-slate-900 dark:text-white">Pro</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {COMPARISON.map((row) => (
                <tr key={row.label}>
                  <td className="py-3 px-5 text-slate-700 dark:text-slate-300">{row.label}</td>
                  <td className="py-3 px-5 font-mono-tabular text-xs text-slate-600 dark:text-slate-400">{row.free}</td>
                  <td className="py-3 px-5 font-mono-tabular text-xs font-medium text-indigo-600 dark:text-[#22D3EE]">{row.pro}</td>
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
