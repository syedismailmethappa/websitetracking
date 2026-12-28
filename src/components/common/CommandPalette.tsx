import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  FileText,
  Globe,
  History,
  LayoutDashboard,
  Moon,
  Palette,
  Plug,
  Radio,
  Search,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Siren,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { cn } from '../../lib/utils';

interface CommandItem {
  id: string;
  label: string;
  section: string;
  icon: typeof LayoutDashboard;
  action: () => void;
  keywords: string;
}

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo<CommandItem[]>(() => {
    const go = (path: string) => () => {
      navigate(path);
      onClose();
    };
    return [
      { id: 'dash', label: 'Dashboard', section: 'Monitoring', icon: LayoutDashboard, action: go('/app'), keywords: 'overview home stats kpi' },
      { id: 'mon', label: 'Monitors — Website', section: 'Monitoring', icon: Globe, action: go('/app/monitors'), keywords: 'http sites uptime' },
      { id: 'api', label: 'Monitors — API', section: 'Monitoring', icon: Server, action: go('/app/api-monitors'), keywords: 'rest json assertions' },
      { id: 'ssl', label: 'Monitors — SSL', section: 'Monitoring', icon: ShieldCheck, action: go('/app/ssl'), keywords: 'tls certificates expiry' },
      { id: 'dns', label: 'Monitors — Domain & DNS', section: 'Monitoring', icon: Radio, action: go('/app/dns'), keywords: 'rdap records cname mx txt' },
      { id: 'inc', label: 'Incidents & AI — Incidents', section: 'Monitoring', icon: Siren, action: go('/app/incidents'), keywords: 'outages alerts maintenance' },
      { id: 'ai', label: 'Incidents & AI — AI Troubleshooter', section: 'Monitoring', icon: Bot, action: go('/app/ai'), keywords: 'gemini diagnostics root cause' },
      { id: 'sp', label: 'Status Pages', section: 'Monitoring', icon: Activity, action: go('/app/status-pages'), keywords: 'public status slug' },
      { id: 'rep', label: 'Reports & Analytics — Reports', section: 'Monitoring', icon: FileText, action: go('/app/reports'), keywords: 'pdf csv export download' },
      { id: 'analytics', label: 'Reports & Analytics — Analytics', section: 'Monitoring', icon: BarChart3, action: go('/app/analytics'), keywords: 'percentiles p95 latency coverage' },
      { id: 'history', label: 'Reports & Analytics — Export History', section: 'Monitoring', icon: History, action: go('/app/reports?tab=history'), keywords: 'runs telegram downloads' },
      { id: 'notif', label: 'Notifications', section: 'Workspace', icon: Bell, action: go('/app/notifications'), keywords: 'telegram email alerts schedule' },
      { id: 'settings', label: 'Settings — General', section: 'Workspace', icon: Settings, action: go('/app/settings'), keywords: 'profile plan quota' },
      { id: 'appearance', label: 'Settings — Appearance', section: 'Workspace', icon: Palette, action: go('/app/settings?tab=appearance'), keywords: 'theme light dark' },
      { id: 'int', label: 'Settings — Integrations', section: 'Workspace', icon: Plug, action: go('/app/integrations'), keywords: 'gmail telegram scheduler env' },
      { id: 'team', label: 'Settings — Team', section: 'Workspace', icon: Users, action: go('/app/team'), keywords: 'roles members rbac' },
      { id: 'security', label: 'Settings — Security', section: 'Workspace', icon: Shield, action: go('/app/settings?tab=security'), keywords: 'sessions audit logs' },
      {
        id: 'theme',
        label: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`,
        section: 'Actions',
        icon: theme === 'dark' ? Sun : Moon,
        action: () => {
          toggleTheme();
          onClose();
        },
        keywords: 'appearance dark light mode',
      },
    ];
  }, [navigate, onClose, theme, toggleTheme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.section.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % Math.max(filtered.length, 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + Math.max(filtered.length, 1)) % Math.max(filtered.length, 1));
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].action();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-[#080D12]/75"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-lg rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[#DDE7E3] dark:border-[#1D2B35]">
          <Search className="w-4 h-4 text-[#64748B] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Jump to section, tab, or action..."
            className="w-full bg-transparent text-sm text-[#10241D] dark:text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="p-1 rounded-md text-[#64748B] hover:text-[#10241D] dark:hover:text-[#F8FAFC] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto py-2">
          {filtered.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-[#52645D] dark:text-[#94A3B8]">
              No matching commands found.
            </p>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.action}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={cn(
                    'w-full flex items-center justify-between px-4 py-2.5 text-left text-sm transition-colors cursor-pointer',
                    idx === activeIndex
                      ? 'bg-[#047857]/10 text-[#047857] dark:bg-[#10B981]/15 dark:text-[#10B981]'
                      : 'text-[#10241D] dark:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D]'
                  )}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0 opacity-80" aria-hidden="true" />
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  <span className="text-xs text-[#64748B] shrink-0 ml-4">{item.section}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-2 border-t border-[#DDE7E3] dark:border-[#1D2B35] text-[11px] text-[#64748B]">
          <span>Use arrow keys and Enter to jump</span>
          <span className="font-mono-tabular">Esc</span>
        </div>
      </div>
    </div>
  );
}
