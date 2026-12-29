import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileBarChart2,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Moon,
  Radar,
  Search,
  Settings,
  Siren,
  Sun,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { BrandMark } from '../common/BrandMark';
import { CommandPalette } from '../common/CommandPalette';
import { PreviewBanner } from '../common/PreviewBanner';
import { cn } from '../../lib/utils';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  matchPrefixes: string[];
}

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: 'MONITORING',
    items: [
      { to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true, matchPrefixes: ['/app'] },
      {
        to: '/app/monitors',
        label: 'Monitors',
        icon: Radar,
        matchPrefixes: ['/app/monitors', '/app/api-monitors', '/app/ssl', '/app/dns'],
      },
      {
        to: '/app/incidents',
        label: 'Incidents & AI',
        icon: Siren,
        matchPrefixes: ['/app/incidents', '/app/ai'],
      },
      {
        to: '/app/status-pages',
        label: 'Status Pages',
        icon: Activity,
        matchPrefixes: ['/app/status-pages'],
      },
      {
        to: '/app/reports',
        label: 'Reports & Analytics',
        icon: FileBarChart2,
        matchPrefixes: ['/app/reports', '/app/analytics'],
      },
    ],
  },
  {
    label: 'WORKSPACE',
    items: [
      {
        to: '/app/notifications',
        label: 'Notifications',
        icon: Bell,
        matchPrefixes: ['/app/notifications'],
      },
      {
        to: '/app/settings',
        label: 'Settings',
        icon: Settings,
        matchPrefixes: ['/app/settings', '/app/integrations', '/app/team'],
      },
    ],
  },
];

function isNavItemActive(item: NavItem, pathname: string): boolean {
  if (item.end) return pathname === '/app' || pathname === '/app/';
  return item.matchPrefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

const ROUTE_TITLES: Record<string, string> = {
  '/app': 'Dashboard',
  '/app/monitors': 'Monitors',
  '/app/api-monitors': 'Monitors',
  '/app/ssl': 'Monitors',
  '/app/dns': 'Monitors',
  '/app/incidents': 'Incidents & AI',
  '/app/ai': 'Incidents & AI',
  '/app/status-pages': 'Status Pages',
  '/app/analytics': 'Reports & Analytics',
  '/app/reports': 'Reports & Analytics',
  '/app/notifications': 'Notifications',
  '/app/integrations': 'Settings',
  '/app/team': 'Settings',
  '/app/settings': 'Settings',
};

function useIstClock(): string {
  const format = () =>
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());

  const [clock, setClock] = useState<string>(format);

  useEffect(() => {
    const id = window.setInterval(() => setClock(format()), 1000);
    return () => window.clearInterval(id);
  }, []);

  return clock;
}

export function AppShell() {
  const {
    user,
    workspaces,
    activeWorkspace,
    switchWorkspace,
    logout,
    mode,
    checkingHealth,
    isAuthenticated,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const navigate = useNavigate();
  const istClock = useIstClock();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
      if (e.key === 'Escape') {
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!profileOpen) return;
    const onDown = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [profileOpen]);

  const currentTitle = useMemo(
    () => ROUTE_TITLES[location.pathname] || 'Console',
    [location.pathname]
  );

  const initials = useMemo(() => {
    const name = user?.fullName || 'PW';
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');
  }, [user?.fullName]);

  const handleLogout = async () => {
    setProfileOpen(false);
    await logout();
    navigate('/');
  };

  if (checkingHealth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F7F6] dark:bg-[#080D12] text-[#52645D] dark:text-[#94A3B8]">
        <div className="inline-flex items-center gap-2.5 text-sm">
          <Loader2 className="w-4 h-4 animate-spin text-[#047857] dark:text-[#10B981]" aria-hidden="true" />
          <span>Verifying workspace session...</span>
        </div>
      </div>
    );
  }

  if (mode === 'live' && !isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return (
    <div className="min-h-screen flex bg-[#F4F7F6] dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={cn(
          'hidden lg:flex flex-col shrink-0 border-r border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] transition-[width] duration-200',
          collapsed ? 'w-[68px]' : 'w-[244px]'
        )}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-[#DDE7E3] dark:border-[#1D2B35]">
          <Link to="/app" className="flex items-center gap-2.5 min-w-0">
            <BrandMark className="w-7 h-7 shrink-0" />
            {!collapsed && (
              <span className="text-sm font-semibold tracking-tight truncate text-[#10241D] dark:text-[#F8FAFC]">
                Website Pulse Check
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="p-1.5 rounded-md text-[#64748B] hover:text-[#10241D] dark:hover:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer transition-colors"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-6" aria-label="Sidebar Navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              {!collapsed && (
                <div className="px-2.5 mb-2 text-[10px] font-semibold tracking-wider text-[#64748B]">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = isNavItemActive(item, location.pathname);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap',
                        active
                          ? 'bg-[#047857]/10 text-[#047857] dark:bg-[#10B981]/12 dark:text-[#10B981]'
                          : 'text-[#52645D] dark:text-[#94A3B8] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] hover:text-[#10241D] dark:hover:text-[#F8FAFC]'
                      )}
                    >
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-[#DDE7E3] dark:border-[#1D2B35]">
          {!collapsed ? (
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#10241D] dark:text-[#F8FAFC] truncate">
                  {activeWorkspace?.name || 'Workspace'}
                </p>
                <p className="text-[11px] font-mono-tabular text-[#64748B] truncate">
                  {mode === 'preview' ? 'Preview Mode' : `${activeWorkspace?.plan?.toUpperCase() || 'FREE'} Plan`}
                </p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Sign out"
                title="Sign out"
                className="p-1.5 rounded-md text-[#64748B] hover:text-[#EF4444] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer shrink-0 transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              className="w-full flex justify-center p-2 rounded-md text-[#64748B] hover:text-[#EF4444] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-[#080D12]/75" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] flex flex-col bg-white dark:bg-[#0B1218] border-r border-[#DDE7E3] dark:border-[#1D2B35] z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#DDE7E3] dark:border-[#1D2B35]">
              <Link to="/app" onClick={() => setMobileOpen(false)} className="flex items-center gap-2.5">
                <BrandMark className="w-6 h-6" />
                <span className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">Website Pulse Check</span>
              </Link>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
                className="p-1.5 rounded-md text-[#64748B] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {workspaces.length > 0 && (
              <div className="px-3 pt-3">
                <select
                  aria-label="Active Workspace"
                  value={activeWorkspace?.id || ''}
                  onChange={(e) => switchWorkspace(e.target.value)}
                  className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#111A22] px-2.5 py-2 text-xs font-medium text-[#10241D] dark:text-[#F8FAFC]"
                >
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name} ({ws.plan.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
              {NAV_GROUPS.map((group) => (
                <div key={group.label}>
                  <div className="px-2.5 mb-2 text-[10px] font-semibold tracking-wider text-[#64748B]">
                    {group.label}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = isNavItemActive(item, location.pathname);
                      return (
                        <Link
                          key={item.to}
                          to={item.to}
                          onClick={() => setMobileOpen(false)}
                          className={cn(
                            'flex items-center gap-2.5 px-2.5 py-2.5 rounded-lg text-sm font-medium',
                            active
                              ? 'bg-[#047857]/10 text-[#047857] dark:bg-[#10B981]/12 dark:text-[#10B981]'
                              : 'text-[#52645D] dark:text-[#94A3B8]'
                          )}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span>{item.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
            <div className="p-3 border-t border-[#DDE7E3] dark:border-[#1D2B35]">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#52645D] dark:text-[#94A3B8] hover:text-[#EF4444]"
              >
                <LogOut className="w-4 h-4" />
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <PreviewBanner />

        <header className="h-14 shrink-0 border-b border-[#DDE7E3] dark:border-[#1D2B35] bg-white/95 dark:bg-[#0B1218]/95 backdrop-blur-sm px-4 lg:px-6 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 rounded-md text-[#52645D] dark:text-[#94A3B8] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            {workspaces.length > 0 && (
              <div className="hidden xl:block">
                <label htmlFor="top-workspace-select" className="sr-only">
                  Workspace selector
                </label>
                <select
                  id="top-workspace-select"
                  value={activeWorkspace?.id || ''}
                  onChange={(e) => switchWorkspace(e.target.value)}
                  className="rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#111A22] px-2.5 py-1.5 text-xs font-medium text-[#10241D] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#10B981]"
                >
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <h1 className="text-sm sm:text-[15px] font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC] truncate">
              {currentTitle}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Command search */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open command search"
              className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#111A22] text-xs text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC] hover:border-[#10B981]/50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden md:inline">Search</span>
              <span className="hidden md:inline font-mono-tabular text-[11px] text-[#64748B]">Ctrl+K</span>
            </button>

            {/* IST Clock */}
            <div
              title="Indian Standard Time (Asia/Kolkata)"
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#111A22] text-[11px] font-mono-tabular text-[#52645D] dark:text-[#94A3B8] whitespace-nowrap"
            >
              <span>{istClock}</span>
              <span className="text-[#64748B]">IST</span>
            </div>

            {/* Theme toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              className="p-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Notifications button */}
            <Link
              to="/app/notifications"
              aria-label="Notifications"
              className="p-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors"
            >
              <Bell className="w-4 h-4" aria-hidden="true" />
            </Link>

            {/* User profile menu */}
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#111A22] hover:bg-white dark:hover:bg-[#17232D] transition-colors cursor-pointer"
              >
                <span className="w-6 h-6 rounded-md bg-[#047857]/15 dark:bg-[#10B981]/20 text-[#047857] dark:text-[#10B981] text-[11px] font-semibold flex items-center justify-center">
                  {initials}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#64748B]" aria-hidden="true" />
              </button>

              {profileOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-56 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#17232D] shadow-xl py-1.5 z-50 text-xs"
                >
                  <div className="px-3.5 py-2 border-b border-[#DDE7E3] dark:border-[#1D2B35]">
                    <p className="font-semibold text-[#10241D] dark:text-[#F8FAFC] truncate">
                      {user?.fullName || 'Workspace User'}
                    </p>
                    <p className="text-[11px] text-[#64748B] truncate">
                      {mode === 'preview' ? 'Preview session' : user?.email || ''}
                    </p>
                  </div>
                  <Link
                    to="/app/settings"
                    role="menuitem"
                    onClick={() => setProfileOpen(false)}
                    className="flex items-center gap-2 px-3.5 py-2 text-[#10241D] dark:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#111A22]"
                  >
                    <User className="w-3.5 h-3.5 text-[#64748B]" />
                    Account & Settings
                  </Link>
                  <Link
                    to="/app/settings?tab=appearance"
                    role="menuitem"
                    onClick={() => setProfileOpen(false)}
                    className="flex items-center gap-2 px-3.5 py-2 text-[#10241D] dark:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#111A22]"
                  >
                    {theme === 'dark' ? (
                      <Sun className="w-3.5 h-3.5 text-[#64748B]" />
                    ) : (
                      <Moon className="w-3.5 h-3.5 text-[#64748B]" />
                    )}
                    Appearance
                  </Link>
                  <div className="my-1 border-t border-[#DDE7E3] dark:border-[#1D2B35]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleLogout}
                    className="w-full flex items-center gap-2 px-3.5 py-2 text-left text-red-600 dark:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          <Outlet />
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
