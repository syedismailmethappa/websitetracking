import { useAuth } from '../../contexts/AuthContext';
import { DEMO_AUDIT_LOGS, DEMO_SESSIONS } from '../../lib/demoData';
import { formatISTShort } from '../../lib/utils';

export function SettingsPage() {
  const { user, activeWorkspace, mode } = useAuth();

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">Workspace & Account Settings</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage profile details, active refresh-token sessions, plan quotas, and security audit history.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">Profile</h3>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div>
              <p className="text-slate-500">Full name</p>
              <p className="font-medium text-[#10241D] dark:text-[#F8FAFC] mt-0.5">{user?.fullName || '—'}</p>
            </div>
            <div>
              <p className="text-slate-500">Email</p>
              <p className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-0.5">{user?.email || '—'}</p>
            </div>
            <div>
              <p className="text-slate-500">Email verification</p>
              <p className="mt-0.5 text-emerald-600 dark:text-[#22C55E]">
                {user?.emailVerified ? 'Verified' : 'Pending'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Connection Mode</p>
              <p className="mt-0.5 font-medium capitalize">{mode === 'live' ? 'Live Django API' : 'Preview Mode'}</p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">Active Plan Quotas</h3>
          <p className="text-slate-500">
            Paid billing is intentionally disabled in this build. Limits are enforced server-side inside Django.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div>
              <p className="text-slate-500">Workspace Plan</p>
              <p className="font-semibold uppercase text-[#047857] dark:text-[#10B981] mt-0.5">{activeWorkspace?.plan || 'free'}</p>
            </div>
            <div>
              <p className="text-slate-500">Monitor Limit</p>
              <p className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-0.5">{activeWorkspace?.monitorLimit ?? 10}</p>
            </div>
            <div>
              <p className="text-slate-500">Detail Retention</p>
              <p className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-0.5">{activeWorkspace?.retentionDays ?? 7} days</p>
            </div>
            <div>
              <p className="text-slate-500">Status Pages</p>
              <p className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-0.5">{activeWorkspace?.statusPageLimit ?? 1}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Sessions */}
      <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
        <div className="px-5 py-4 border-b border-[#DDE7E3] dark:border-[#1D2B35]">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">Active Sessions (JWT Refresh Rotation)</h3>
        </div>
        <table className="w-full text-xs text-left">
          <thead className="border-b border-[#DDE7E3]/70 dark:border-[#1D2B35] text-slate-500">
            <tr>
              <th className="py-2.5 px-5 font-medium">Device</th>
              <th className="py-2.5 px-4 font-medium">IP Address</th>
              <th className="py-2.5 px-5 font-medium text-right">Last Active</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
            {DEMO_SESSIONS.map((s) => (
              <tr key={s.id}>
                <td className="py-3 px-5 text-[#10241D] dark:text-[#F8FAFC]">
                  {s.device} {s.current && <span className="text-emerald-600 dark:text-[#22C55E] ml-2">· Current</span>}
                </td>
                <td className="py-3 px-4 font-mono-tabular text-slate-500">{s.ipAddress}</td>
                <td className="py-3 px-5 text-right font-mono-tabular text-slate-500">{formatISTShort(s.lastActiveAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Audit Logs */}
      <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
        <div className="px-5 py-4 border-b border-[#DDE7E3] dark:border-[#1D2B35]">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">Security Audit Log</h3>
        </div>
        <table className="w-full text-xs text-left">
          <thead className="border-b border-[#DDE7E3]/70 dark:border-[#1D2B35] text-slate-500">
            <tr>
              <th className="py-2.5 px-5 font-medium">Actor</th>
              <th className="py-2.5 px-4 font-medium">Action</th>
              <th className="py-2.5 px-4 font-medium">Target</th>
              <th className="py-2.5 px-5 font-medium text-right">Timestamp</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
            {DEMO_AUDIT_LOGS.map((a) => (
              <tr key={a.id}>
                <td className="py-3 px-5 font-mono-tabular text-slate-800 dark:text-slate-200">{a.actor}</td>
                <td className="py-3 px-4 font-mono-tabular text-[#047857] dark:text-[#10B981]">{a.action}</td>
                <td className="py-3 px-4 text-[#52645D] dark:text-[#94A3B8]">{a.target}</td>
                <td className="py-3 px-5 text-right font-mono-tabular text-slate-500">{formatISTShort(a.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
