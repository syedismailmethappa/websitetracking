import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { BrandMark } from '../common/BrandMark';

export function PublicHeader() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-[#080D17]/85 backdrop-blur-md">
      <div className="max-w-[1280px] mx-auto px-5 h-16 flex items-center justify-between gap-8">
        <Link
          to="/"
          className="inline-flex items-center gap-2.5 text-base font-semibold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          <BrandMark className="w-6 h-6 shrink-0" />
          <span>PulseWatch AI</span>
        </Link>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
          <a href="/#features" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Features
          </a>
          <a href="/#monitoring" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Monitoring
          </a>
          <a href="/#integrations" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Integrations
          </a>
          <Link to="/pricing" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Pricing
          </Link>
          <Link to="/status/my-company" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Status
          </Link>
        </nav>

        <div className="hidden md:flex items-center shrink-0">
          <Link
            to="/login"
            className="px-4 py-2 text-xs font-medium text-white bg-[#6366F1] hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          >
            Sign in
          </Link>
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label="Toggle navigation menu"
          className="md:hidden p-2 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1424] px-5 py-4 flex flex-col gap-3">
          <a href="/#features" onClick={() => setMobileOpen(false)} className="py-1.5 text-sm text-slate-700 dark:text-slate-200">
            Features
          </a>
          <a href="/#monitoring" onClick={() => setMobileOpen(false)} className="py-1.5 text-sm text-slate-700 dark:text-slate-200">
            Monitoring
          </a>
          <a href="/#integrations" onClick={() => setMobileOpen(false)} className="py-1.5 text-sm text-slate-700 dark:text-slate-200">
            Integrations
          </a>
          <Link to="/pricing" onClick={() => setMobileOpen(false)} className="py-1.5 text-sm text-slate-700 dark:text-slate-200">
            Pricing
          </Link>
          <Link to="/status/my-company" onClick={() => setMobileOpen(false)} className="py-1.5 text-sm text-slate-700 dark:text-slate-200">
            Status
          </Link>
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex gap-3">
            <Link
              to="/login"
              onClick={() => setMobileOpen(false)}
              className="flex-1 text-center py-2.5 text-xs font-medium text-white bg-[#6366F1] rounded-lg"
            >
              Sign in
            </Link>
            <Link
              to="/register"
              onClick={() => setMobileOpen(false)}
              className="flex-1 text-center py-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
            >
              Create account
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
