import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { BrandMark } from '../common/BrandMark';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';

export function PublicHeader() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const { mode, checkingHealth, isAuthenticated } = useAuth();
  const showConsoleCta = !checkingHealth && mode === 'live' && isAuthenticated;

  return (
    <header className="sticky top-0 z-40 border-b border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6]/90 dark:bg-[#080D12]/90 backdrop-blur-md">
      <div className="max-w-[1280px] mx-auto px-5 h-16 flex items-center justify-between gap-6">
        <Link
          to="/"
          className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC] whitespace-nowrap shrink-0"
        >
          <BrandMark className="w-7 h-7 shrink-0" />
          <span>PulseWatch AI</span>
        </Link>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#52645D] dark:text-[#94A3B8]">
          <a href="/#capabilities" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0">
            Capabilities
          </a>
          <a href="/#alerts" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0">
            Alerts & AI
          </a>
          <a href="/#status-preview" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0">
            Status Pages
          </a>
          <Link to="/pricing" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors whitespace-nowrap shrink-0">
            Pricing
          </Link>
        </nav>

        <div className="hidden md:flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            className="p-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-[#52645D] dark:text-[#94A3B8] hover:text-[#10241D] dark:hover:text-[#F8FAFC] hover:bg-white dark:hover:bg-[#17232D] transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          {showConsoleCta ? (
            <Link
              to="/app"
              className="px-4 py-2 text-xs font-semibold text-white bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]"
            >
              Open Console
            </Link>
          ) : (
            <>
              <Link
                to="/login"
                className="px-3.5 py-2 text-xs font-medium text-[#10241D] dark:text-[#F8FAFC] hover:bg-white dark:hover:bg-[#17232D] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </Link>
              <Link
                to="/register"
                className="px-4 py-2 text-xs font-semibold text-white bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]"
              >
                Get Started
              </Link>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label="Toggle navigation menu"
          className="md:hidden p-2 rounded-lg text-[#10241D] dark:text-[#F8FAFC] hover:bg-white dark:hover:bg-[#17232D] cursor-pointer"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-5 py-4 flex flex-col gap-3">
          <a href="/#capabilities" onClick={() => setMobileOpen(false)} className="py-1.5 text-sm text-[#10241D] dark:text-[#F8FAFC]">
            Capabilities
          </a>
          <a href="/#alerts" onClick={() => setMobileOpen(false)} className="py-1.5 text-sm text-[#10241D] dark:text-[#F8FAFC]">
            Alerts & AI
          </a>
          <a href="/#status-preview" onClick={() => setMobileOpen(false)} className="py-1.5 text-sm text-[#10241D] dark:text-[#F8FAFC]">
            Status Pages
          </a>
          <Link to="/pricing" onClick={() => setMobileOpen(false)} className="py-1.5 text-sm text-[#10241D] dark:text-[#F8FAFC]">
            Pricing
          </Link>
          <div className="pt-3 border-t border-[#DDE7E3] dark:border-[#1D2B35] flex gap-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="px-3 py-2.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-[#52645D] dark:text-[#94A3B8]"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {showConsoleCta ? (
              <Link
                to="/app"
                onClick={() => setMobileOpen(false)}
                className="flex-1 text-center py-2.5 text-xs font-semibold text-white bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] rounded-lg"
              >
                Open Console
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  onClick={() => setMobileOpen(false)}
                  className="flex-1 text-center py-2.5 text-xs font-medium text-[#10241D] dark:text-[#F8FAFC] border border-[#DDE7E3] dark:border-[#1D2B35] rounded-lg"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  onClick={() => setMobileOpen(false)}
                  className="flex-1 text-center py-2.5 text-xs font-semibold text-white bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] rounded-lg"
                >
                  Get Started
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
