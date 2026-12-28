import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Moon, Palette, Plug, Settings, Shield, Sun, Users } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { IntegrationsPage } from './IntegrationsPage';
import { TeamPage } from './TeamPage';
import { DEMO_AUDIT_LOGS, DEMO_SESSIONS } from '../../lib/demoData';
import { cn, formatISTShort } from '../../lib/utils';

export type SettingsHubTab = 'general' | 'appearance' | 'integrations' | 'team' | 'security';

const TABS: Array<{ id: SettingsHubTab; label: string; icon: typeof Settings }> = [
  { id: 'general', label: 'General', icon: Settings },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'team', label: 'Team', icon: Users },
  { id: 'security', label: 'Security', icon: Shield },
];

function GeneralSettingsPanel() {
  const { user, activeWorkspace, mode } = useAuth();
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">General Settings</h2>
        <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5">
          Workspace profile details and server-enforced plan quotas.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">Profile</h3>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div>
              <p className="text-[#64748B]">Full name</p>
              <p className="font-medium text-[#10241D] dark:text-[#F8FAFC] mt-0.5">{user?.fullName || '—'}</p>
            </div>
            <div>
              <p className="text-[#64748B]">Email</p>
              <p className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-0.5">{user?.email || '—'}</p>
            </div>
            <div>
              <p className="text-[#64748B]">Email verification</p>
              <p className="mt-0.5 text-[#047857] dark:text-[#22C55E]">
                {user?.emailVerified ? 'Verified' : 'Pending'}
              </p>
            </div>
            <div>
              <p className="text-[#64748B]">Connection Mode</p>
              <p className="mt-0.5 font-medium capitalize text-[#10241D] dark:text-[#F8FAFC]">
                {mode === 'live' ? 'Live Django API' : 'Preview Mode'}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">Active Plan Quotas</h3>
          <p className="text-[#64748B]">
            Limits are enforced server-side inside Django. Paid billing is deferred.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div>
              <p className="text-[#64748B]">Workspace Plan</p>
              <p className="font-semibold uppercase text-[#047857] dark:text-[#10B981] mt-0.5">
                {activeWorkspace?.plan || 'free'}
              </p>
            </div>
            <div>
              <p className="text-[#64748B]">Monitor Limit</p>
              <p className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-0.5">
                {activeWorkspace?.monitorLimit ?? 10}
              </p>
            </div>
            <div>
              <p className="text-[#64748B]">Detail Retention</p>
              <p className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-0.5">
                {activeWorkspace?.retentionDays ?? 7} days
              </p>
            </div>
            <div>
              <p className="text-[#64748B]">Status Pages</p>
              <p className="font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-0.5">
                {activeWorkspace?.statusPageLimit ?? 1}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AppearanceSettingsPanel() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">Appearance</h2>
        <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5">
          Switch between the Graphite & Emerald dark command center and crisp light workspace mode. Preference saves locally in your browser.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl">
        <button
          type="button"
          onClick={() => setTheme('dark')}
          className={cn(
            'rounded-xl border p-5 text-left transition-colors cursor-pointer space-y-3',
            theme === 'dark'
              ? 'border-[#10B981] bg-[#111A22]'
              : 'border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] hover:border-[#10B981]/60'
          )}
        >
          <div className="flex items-center justify-between">
            <Moon className="w-5 h-5 text-[#10B981]" aria-hidden="true" />
            <span className="text-[11px] font-semibold text-[#10B981]">
              {theme === 'dark' ? 'Active' : 'Select'}
            </span>
          </div>
          <div>
            <p className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">Graphite Dark</p>
            <p className="text-xs text-[#64748B] mt-0.5">Canvas #080D12 · Emerald #10B981</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTheme('light')}
          className={cn(
            'rounded-xl border p-5 text-left transition-colors cursor-pointer space-y-3',
            theme === 'light'
              ? 'border-[#047857] bg-white'
              : 'border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] hover:border-[#047857]/60'
          )}
        >
          <div className="flex items-center justify-between">
            <Sun className="w-5 h-5 text-[#047857]" aria-hidden="true" />
            <span className="text-[11px] font-semibold text-[#047857]">
              {theme === 'light' ? 'Active' : 'Select'}
            </span>
          </div>
          <div>
            <p className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">Soft Mint Light</p>
            <p className="text-xs text-[#64748B] mt-0.5">Canvas #F4F7F6 · Emerald #047857</p>
          </div>
        </button>
      </div>
    </div>
  );
}

function SecuritySettingsPanel() {
  const { mode } = useAuth();
  const isLive = mode === 'live';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">Security</h2>
        <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5">
          Workspace isolation, encrypted credentials, SSRF protections, and session auditing.
        </p>
      </div>

      {isLive ? (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-6 space-y-2 text-xs text-[#52645D] dark:text-[#94A3B8]">
          <p className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            Active security boundaries
          </p>
          <p>• JWT access tokens rotate automatically with refresh cookies managed by Django.</p>
          <p>• Monitor authentication credentials are encrypted at rest and never returned to the browser.</p>
          <p>• Outbound checks enforce public IPv4/IPv6 validation and redirect origin pinning.</p>
          <p>• Per-monitor configuration change history is available inside each monitor&apos;s Check History drawer.</p>
        </div>
      ) : (
        <>
          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
            <div className="px-5 py-3.5 border-b border-[#DDE7E3] dark:border-[#1D2B35]">
              <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                Active Sessions (Sample Preview)
              </h3>
            </div>
            <table className="w-full text-xs text-left">
              <thead className="border-b border-[#DDE7E3]/70 dark:border-[#1D2B35] text-[#64748B]">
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
                      {s.device}{' '}
                      {s.current && <span className="text-[#047857] dark:text-[#22C55E] ml-2">· Current</span>}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-[#64748B]">{s.ipAddress}</td>
                    <td className="py-3 px-5 text-right font-mono-tabular text-[#64748B]">
                      {formatISTShort(s.lastActiveAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
            <div className="px-5 py-3.5 border-b border-[#DDE7E3] dark:border-[#1D2B35]">
              <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                Security Audit Log (Sample Preview)
              </h3>
            </div>
            <table className="w-full text-xs text-left">
              <thead className="border-b border-[#DDE7E3]/70 dark:border-[#1D2B35] text-[#64748B]">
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
                    <td className="py-3 px-5 font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]">{a.actor}</td>
                    <td className="py-3 px-4 font-mono-tabular text-[#047857] dark:text-[#10B981]">{a.action}</td>
                    <td className="py-3 px-4 text-[#52645D] dark:text-[#94A3B8]">{a.target}</td>
                    <td className="py-3 px-5 text-right font-mono-tabular text-[#64748B]">
                      {formatISTShort(a.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export function SettingsHubPage({ defaultTab = 'general' }: { defaultTab?: SettingsHubTab }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const paramTab = searchParams.get('tab') as SettingsHubTab | null;
  const resolvedInitial =
    paramTab && TABS.some((t) => t.id === paramTab) ? paramTab : defaultTab;

  const [tab, setTab] = useState<SettingsHubTab>(resolvedInitial);

  useEffect(() => {
    const next = paramTab && TABS.some((t) => t.id === paramTab) ? paramTab : defaultTab;
    setTab(next);
  }, [defaultTab, paramTab]);

  const selectTab = (next: SettingsHubTab) => {
    setTab(next);
    if (next === 'integrations') navigate('/app/integrations', { replace: true });
    else if (next === 'team') navigate('/app/team', { replace: true });
    else if (next === 'general') navigate('/app/settings', { replace: true });
    else navigate(`/app/settings?tab=${next}`, { replace: true });
  };

  return (
    <div className="space-y-6">
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex flex-wrap items-center gap-1 border-b border-[#DDE7E3] dark:border-[#1D2B35]"
      >
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => selectTab(t.id)}
              className={cn(
                'inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors cursor-pointer whitespace-nowrap',
                active
                  ? 'border-[#047857] dark:border-[#10B981] text-[#047857] dark:text-[#10B981]'
                  : 'border-transparent text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC]'
              )}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'general' && <GeneralSettingsPanel />}
      {tab === 'appearance' && <AppearanceSettingsPanel />}
      {tab === 'integrations' && <IntegrationsPage />}
      {tab === 'team' && <TeamPage />}
      {tab === 'security' && <SecuritySettingsPanel />}
    </div>
  );
}
