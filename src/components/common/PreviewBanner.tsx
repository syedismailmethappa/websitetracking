import { Info, RefreshCw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

export function PreviewBanner() {
  const { mode, checkingHealth, recheckBackend } = useAuth();

  if (mode === 'live' || checkingHealth) return null;

  return (
    <div
      role="status"
      className="border-b border-amber-500/25 bg-amber-50 dark:bg-amber-500/10 px-4 py-2 text-xs text-amber-900 dark:text-amber-200"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 max-w-[1600px] mx-auto">
        <div className="flex items-center gap-2 min-w-0">
          <Info className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          <span className="font-medium">Preview Mode</span>
          <span className="text-amber-800/80 dark:text-amber-200/80">
            Django API is unreachable in this environment. Viewing demonstration data only — live monitoring and credential management are disabled.
          </span>
        </div>
        <button
          type="button"
          onClick={() => void recheckBackend()}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" aria-hidden="true" />
          Retry API
        </button>
      </div>
    </div>
  );
}
