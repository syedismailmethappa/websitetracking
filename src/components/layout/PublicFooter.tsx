import { Link } from 'react-router-dom';
import { BrandMark } from '../common/BrandMark';

export function PublicFooter() {
  return (
    <footer className="border-t border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218]">
      <div className="max-w-[1280px] mx-auto px-5 py-12 flex flex-col md:flex-row items-start md:items-center justify-between gap-8">
        <div>
          <Link to="/" className="inline-flex items-center gap-2.5 text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            <BrandMark className="w-6 h-6" />
            <span>PulseWatch AI</span>
          </Link>
          <p className="mt-2 text-xs text-[#52645D] dark:text-[#94A3B8]">
            Website, API, SSL, and DNS observability engineered for reliability.
          </p>
        </div>

        <nav className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#52645D] dark:text-[#94A3B8]">
          <Link to="/pricing" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors">
            Pricing
          </Link>
          <Link to="/login" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors">
            Sign In
          </Link>
          <Link to="/register" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors">
            Get Started
          </Link>
          <Link to="/app" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors">
            Open Console
          </Link>
        </nav>

        <p className="text-xs text-[#64748B]">
          © 2026 PulseWatch AI.
        </p>
      </div>
    </footer>
  );
}
