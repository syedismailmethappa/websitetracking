import { DEMO_MEMBERS } from '../../lib/demoData';
import { formatISTShort } from '../../lib/utils';

const ROLE_DESCRIPTIONS = [
  { role: 'Owner', perms: 'Full workspace control, member deletion, plan settings, and credentials.' },
  { role: 'Admin', perms: 'Create/edit monitors, manage incidents, channels, and invite members.' },
  { role: 'Member', perms: 'Manage monitors, post incident updates, run AI troubleshooting.' },
  { role: 'Viewer', perms: 'Read-only access to dashboards, analytics, reports, and status pages.' },
];

export function TeamPage() {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Team Management</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Workspace isolation and role-based permissions are enforced on every Django REST Framework endpoint.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1424]/70 text-slate-500">
            <tr>
              <th className="py-3 px-5 font-medium">Member</th>
              <th className="py-3 px-4 font-medium">Email</th>
              <th className="py-3 px-4 font-medium">Role</th>
              <th className="py-3 px-5 font-medium text-right">Joined</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {DEMO_MEMBERS.map((m) => (
              <tr key={m.id}>
                <td className="py-3 px-5 font-medium text-slate-900 dark:text-slate-100">{m.fullName}</td>
                <td className="py-3 px-4 font-mono-tabular text-slate-600 dark:text-slate-300">{m.email}</td>
                <td className="py-3 px-4 capitalize text-indigo-600 dark:text-[#22D3EE] font-medium">{m.role}</td>
                <td className="py-3 px-5 text-right font-mono-tabular text-slate-500">{formatISTShort(m.joinedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {ROLE_DESCRIPTIONS.map((r) => (
          <div key={r.role} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-4">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">{r.role}</h3>
            <p className="mt-1.5 text-xs text-slate-500">{r.perms}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
