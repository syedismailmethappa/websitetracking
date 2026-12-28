import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  FileText,
  Globe,
  LayoutDashboard,
  Moon,
  Plug,
  Radio,
  Search,
  Server,
  Settings,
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
      { id: 'dash', label: 'Dashboard', section: 'Navigation', icon: LayoutDashboard, action: go('/app'), keywords: 'overview home stats' },
      { id: 'web', label: 'Website Monitors', section: 'Navigation', icon: Globe, action: go('/app/monitors'), keywords: 'http sites uptime' },
      { id: 'api', label: 'API Monitors', section: 'Navigation', icon: Server, action: go('/app/api-monitors'), keywords: 'rest json assertions' },
      { id: 'ssl', label: 'SSL Monitoring', section: 'Navigation', icon: ShieldCheck, action: go('/app/ssl'), keywords: 'tls certificates expiry' },
      { id: 'dns', label: 'Domain & DNS', section: 'Navigation', icon: Radio, action: go('/app/dns'), keywords: 'rdap records cname mx txt' },
      { id: 'inc', label: 'Incidents', section: 'Navigation', icon: Siren, action: go('/app/incidents'), keywords: 'outages alerts maintenance' },
      { id: 'ai', label: 'AI Troubleshooter', section: 'Navigation', icon: Bot, action: go('/app/ai'), keywords: 'gemini diagnostics errors' },
      { id: 'sp', label: 'Status Pages', section: 'Navigation', icon: Activity, action: go('/app/status-pages'), keywords: 'public status' },
      { id: 'analytics', label: 'Analytics', section: 'Navigation', icon: BarChart3, action: go('/app/analytics'), keywords: 'percentiles latency coverage' },
      { id: 'reports', label: 'Reports', section: 'Navigation', icon: FileText, action: go('/app/reports'), keywords: 'csv pdf export' },
      { id: 'notif', label: 'Notifications', section: 'Navigation', icon: Bell, action: go('/app/notifications'), keywords: 'alerts inbox' },
      { id: 'int', label: 'Integrations', section: 'Navigation', icon: Plug, action: go('/app/integrations'), keywords: 'gmail telegram scheduler' },
      { id: 'team', label: 'Team Management', section: 'Navigation', icon: Users, action: go('/app/team'), keywords: 'roles members' },
      { id: 'settings', label: 'Settings', section: 'Navigation', icon: Settings, action: go('/app/settings'), keywords: 'profile sessions audit' },
      { id: 'public-status', label: 'View Public Status Page', section: 'Actions', icon: Globe, action: go('/status/my-company'), keywords: 'external preview' },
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
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-slate-950/60 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Jump to page or action..."
            className="w-full bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="p-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto py-2">
          {filtered.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-500">No matching commands found.</p>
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
                      ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  )}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0 opacity-75" aria-hidden="true" />
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  <span className="text-xs text-slate-400 shrink-0 ml-4">{item.section}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
          <span>Use arrow keys to navigate and Enter to select</span>
          <span className="font-mono-tabular">Esc</span>
        </div>
      </div>
    </div>
  );
}
