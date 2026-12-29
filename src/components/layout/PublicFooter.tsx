import { Link } from 'react-router-dom';
import { BrandMark } from '../common/BrandMark';

export function PublicFooter() {
  return (
    <footer className="border-t border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218]">
      <div className="max-w-[1200px] mx-auto px-5 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <Link to="/" className="inline-flex items-center gap-2 text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
          <BrandMark className="w-6 h-6" />
          <span>Website Pulse Check</span>
        </Link>

        <nav className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#52645D] dark:text-[#94A3B8]">
          <Link to="/" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors">
            Pulse Check
          </Link>
          <Link to="/pricing" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors">
            Pricing
          </Link>
          <Link to="/login" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors">
            Sign In
          </Link>
          <Link to="/app" className="hover:text-[#10241D] dark:hover:text-[#F8FAFC] transition-colors">
            Console
          </Link>
        </nav>

        <p className="text-xs text-[#64748B]">© 2026 Website Pulse Check</p>
      </div>
    </footer>
  );
}
