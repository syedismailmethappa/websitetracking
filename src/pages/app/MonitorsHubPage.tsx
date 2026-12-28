import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Globe, Radio, Server, ShieldCheck } from 'lucide-react';
import { MonitorsPage } from './MonitorsPage';
import { SslMonitoringPage } from './SslMonitoringPage';
import { DnsMonitoringPage } from './DnsMonitoringPage';
import { cn } from '../../lib/utils';

export type MonitorsHubTab = 'website' | 'api' | 'ssl' | 'dns';

const TABS: Array<{ id: MonitorsHubTab; label: string; route: string; icon: typeof Globe }> = [
  { id: 'website', label: 'Website', route: '/app/monitors', icon: Globe },
  { id: 'api', label: 'API', route: '/app/api-monitors', icon: Server },
  { id: 'ssl', label: 'SSL', route: '/app/ssl', icon: ShieldCheck },
  { id: 'dns', label: 'Domain & DNS', route: '/app/dns', icon: Radio },
];

export function MonitorsHubPage({ defaultTab = 'website' }: { defaultTab?: MonitorsHubTab }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<MonitorsHubTab>(defaultTab);

  useEffect(() => {
    setTab(defaultTab);
  }, [defaultTab]);

  const selectTab = (next: MonitorsHubTab) => {
    setTab(next);
    const meta = TABS.find((t) => t.id === next);
    if (meta) navigate(meta.route, { replace: true });
  };

  return (
    <div className="space-y-6">
      <div
        role="tablist"
        aria-label="Monitor categories"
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

      {tab === 'website' && <MonitorsPage defaultType="website" />}
      {tab === 'api' && <MonitorsPage defaultType="api" />}
      {tab === 'ssl' && <SslMonitoringPage />}
      {tab === 'dns' && <DnsMonitoringPage />}
    </div>
  );
}
