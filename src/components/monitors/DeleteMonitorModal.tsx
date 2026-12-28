import { useEffect } from 'react';
import { AlertCircle, Loader2, Trash2, X } from 'lucide-react';
import type { Monitor } from '../../types';

interface DeleteMonitorModalProps {
  monitor: Monitor | null;
  isDeleting: boolean;
  error: string;
  onClose: () => void;
  onConfirm: (monitor: Monitor) => void;
}

export function DeleteMonitorModal({
  monitor,
  isDeleting,
  error,
  onClose,
  onConfirm,
}: DeleteMonitorModalProps) {
  useEffect(() => {
    if (!monitor) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [monitor, isDeleting, onClose]);

  if (!monitor) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60"
      onClick={() => {
        if (!isDeleting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-monitor-title"
    >
      <div
        className="w-full max-w-md rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <h3 id="delete-monitor-title" className="text-base font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                Delete monitor?
              </h3>
              <p className="text-xs text-slate-500">This action cannot be undone.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            aria-label="Close delete confirmation"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#0B1218] p-3 text-xs space-y-1">
          <p className="font-medium text-[#10241D] dark:text-[#F8FAFC]">{monitor.name}</p>
          <p className="font-mono-tabular text-[11px] text-slate-500 break-all">
            {monitor.method} {monitor.url}
          </p>
        </div>

        <p className="text-xs text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
          Deleting this {monitor.type === 'website' ? 'website' : 'API'} monitor stops scheduled checks, removes it from status pages, and frees one monitor slot in your workspace plan. Historical report runs are preserved.
        </p>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-3 flex items-start gap-2 text-xs text-red-800 dark:text-red-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-[#EF4444]" aria-hidden="true" />
            <span className="break-words">{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="px-4 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(monitor)}
            disabled={isDeleting}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Deleting...
              </>
            ) : (
              'Delete Monitor'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
