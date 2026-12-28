import { Link } from 'react-router-dom';
import { BrandMark } from '../common/BrandMark';

export function PublicFooter() {
  return (
    <footer className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#080D17]">
      <div className="max-w-[1280px] mx-auto px-5 py-12 flex flex-col md:flex-row items-start md:items-center justify-between gap-8">
        <div>
          <Link to="/" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <BrandMark className="w-5 h-5" />
            <span>PulseWatch AI</span>
          </Link>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Monitor everything. Detect problems. Stay online.
          </p>
        </div>

        <nav className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600 dark:text-slate-400">
          <Link to="/pricing" className="hover:text-slate-900 dark:hover:text-white transition-colors">
            Pricing
          </Link>
          <Link to="/status/my-company" className="hover:text-slate-900 dark:hover:text-white transition-colors">
            Public Status
          </Link>
          <Link to="/login" className="hover:text-slate-900 dark:hover:text-white transition-colors">
            Sign in
          </Link>
          <Link to="/register" className="hover:text-slate-900 dark:hover:text-white transition-colors">
            Register
          </Link>
          <Link to="/app" className="hover:text-slate-900 dark:hover:text-white transition-colors">
            Open Console
          </Link>
        </nav>

        <p className="text-xs text-slate-500 dark:text-slate-500">
          © 2026 PulseWatch AI. Built with Django, PostgreSQL, and React.
        </p>
      </div>
    </footer>
  );
}
