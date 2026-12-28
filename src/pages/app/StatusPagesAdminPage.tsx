import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { DEMO_STATUS_PAGE } from '../../lib/demoData';
import { MonitorStatusText } from '../../components/common/StatusText';
import { useAuth } from '../../contexts/AuthContext';

export function StatusPagesAdminPage() {
  const { activeWorkspace } = useAuth();
  const page = DEMO_STATUS_PAGE;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Public Status Pages</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Share availability without exposing internal endpoints, credentials, or diagnostics.
            {activeWorkspace ? ` · Plan limit: ${activeWorkspace.statusPageLimit} page(s)` : ''}
          </p>
        </div>
        <Link
          to={`/status/${page.slug}`}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
        >
          Open Public View
          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
        </Link>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">{page.title}</h3>
            <p className="text-xs font-mono-tabular text-slate-500 mt-1">/status/{page.slug}</p>
          </div>
          <span className="text-xs text-slate-500">
            Visibility: {page.isPublic ? 'Public' : 'Private'} · Theme: {page.theme}
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
          {page.components.map((comp) => (
            <div key={comp.id} className="py-3 flex items-center justify-between gap-3 text-xs">
              <div>
                <p className="font-medium text-slate-900 dark:text-white">{comp.name}</p>
                <p className="text-slate-500">{comp.description}</p>
              </div>
              <div className="flex items-center gap-4">
                <span className="font-mono-tabular text-slate-500">
                  {comp.uptime90d !== null ? `${comp.uptime90d.toFixed(2)}% (90d)` : 'Unknown'}
                </span>
                <MonitorStatusText status={comp.status} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
