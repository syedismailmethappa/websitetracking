import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, Siren } from 'lucide-react';
import { IncidentsPage, type IncidentTroubleshootSeed } from './IncidentsPage';
import { AiTroubleshooterPage } from './AiTroubleshooterPage';
import { cn } from '../../lib/utils';

export type IncidentsHubTab = 'incidents' | 'ai';

const TABS: Array<{ id: IncidentsHubTab; label: string; route: string; icon: typeof Siren }> = [
  { id: 'incidents', label: 'Incidents', route: '/app/incidents', icon: Siren },
  { id: 'ai', label: 'AI Troubleshooter', route: '/app/ai', icon: Bot },
];

export function IncidentsHubPage({ defaultTab = 'incidents' }: { defaultTab?: IncidentsHubTab }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<IncidentsHubTab>(defaultTab);
  const [seed, setSeed] = useState<IncidentTroubleshootSeed | null>(null);

  useEffect(() => {
    setTab(defaultTab);
  }, [defaultTab]);

  const selectTab = (next: IncidentsHubTab) => {
    setTab(next);
    const meta = TABS.find((t) => t.id === next);
    if (meta) navigate(meta.route, { replace: true });
  };

  const handleTroubleshoot = (nextSeed: IncidentTroubleshootSeed) => {
    setSeed(nextSeed);
    setTab('ai');
    navigate('/app/ai', { replace: true });
  };

  return (
    <div className="space-y-6">
      <div
        role="tablist"
        aria-label="Incidents and AI sections"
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

      {tab === 'incidents' && <IncidentsPage onTroubleshoot={handleTroubleshoot} />}
      {tab === 'ai' && <AiTroubleshooterPage initialSeed={seed} />}
    </div>
  );
}
