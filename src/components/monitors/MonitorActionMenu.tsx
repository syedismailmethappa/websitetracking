import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  History,
  Loader2,
  MoreVertical,
  Pause,
  Pencil,
  Play,
  Trash2,
} from 'lucide-react';
import type { Monitor } from '../../types';
import { isMonitorPaused } from '../../lib/monitors';

interface MonitorActionMenuProps {
  monitor: Monitor;
  isLive: boolean;
  canWrite: boolean;
  isRunning: boolean;
  isTogglingPause: boolean;
  onRunCheck: (monitor: Monitor) => void;
  onEdit: (monitor: Monitor) => void;
  onTogglePause: (monitor: Monitor) => void;
  onViewHistory: (monitor: Monitor) => void;
  onDelete: (monitor: Monitor) => void;
}

export function MonitorActionMenu({
  monitor,
  isLive,
  canWrite,
  isRunning,
  isTogglingPause,
  onRunCheck,
  onEdit,
  onTogglePause,
  onViewHistory,
  onDelete,
}: MonitorActionMenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number; openUp: boolean }>({
    top: 0,
    left: 0,
    openUp: false,
  });

  const paused = isMonitorPaused(monitor);
  const mutationsDisabled = !isLive || !canWrite;
  const mutationTitle = !isLive
    ? 'Connect the Django backend to modify monitors'
    : !canWrite
    ? 'Viewer role has read-only access'
    : undefined;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const menuWidth = 208;
    const estimatedHeight = 224;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
    const top = openUp ? rect.top - 6 : rect.bottom + 6;
    const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));
    setCoords({ top, left, openUp });
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        triggerRef.current &&
        !triggerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleScrollOrResize = () => setOpen(false);

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  return (
    <div className="inline-flex items-center justify-end gap-1.5">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${monitor.name}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500"
      >
        {isRunning || isTogglingPause ? (
          <Loader2 className="w-4 h-4 animate-spin text-indigo-500" aria-hidden="true" />
        ) : (
          <MoreVertical className="w-4 h-4" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`${monitor.name} actions`}
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: coords.top,
            left: coords.left,
            transform: coords.openUp ? 'translateY(-100%)' : 'none',
          }}
          className="z-[70] w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111C30] shadow-xl py-1.5 text-xs"
        >
          <button
            type="button"
            role="menuitem"
            disabled={mutationsDisabled || isRunning}
            title={mutationTitle}
            onClick={() => {
              setOpen(false);
              onRunCheck(monitor);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            {isRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5 shrink-0 text-indigo-500" aria-hidden="true" />
            )}
            <span>{isRunning ? 'Running Check...' : 'Run Check'}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={mutationsDisabled}
            title={mutationTitle}
            onClick={() => {
              setOpen(false);
              onEdit(monitor);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <Pencil className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span>Edit Monitor</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={mutationsDisabled || isTogglingPause}
            title={mutationTitle}
            onClick={() => {
              setOpen(false);
              onTogglePause(monitor);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            {paused ? (
              <>
                <Play className="w-3.5 h-3.5 shrink-0 text-emerald-500" aria-hidden="true" />
                <span>Resume Monitor</span>
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5 shrink-0 text-amber-500" aria-hidden="true" />
                <span>Pause Monitor</span>
              </>
            )}
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onViewHistory(monitor);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
          >
            <History className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <span>View Check History</span>
          </button>

          <div className="my-1 border-t border-slate-200 dark:border-slate-800" />

          <button
            type="button"
            role="menuitem"
            disabled={mutationsDisabled}
            title={mutationTitle}
            onClick={() => {
              setOpen(false);
              onDelete(monitor);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Delete Monitor</span>
          </button>
        </div>
      )}
    </div>
  );
}
