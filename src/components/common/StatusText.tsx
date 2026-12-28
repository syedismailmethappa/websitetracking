import { AlertTriangle, CheckCircle2, Clock, HelpCircle, PauseCircle, XCircle } from 'lucide-react';
import type { IncidentStatus, MonitorStatus } from '../../types';
import { cn } from '../../lib/utils';

const MONITOR_META: Record<
  MonitorStatus,
  { label: string; colorClass: string; Icon: typeof CheckCircle2 }
> = {
  online: {
    label: 'Online',
    colorClass: 'text-[#047857] dark:text-[#22C55E]',
    Icon: CheckCircle2,
  },
  offline: {
    label: 'Offline',
    colorClass: 'text-red-600 dark:text-[#EF4444]',
    Icon: XCircle,
  },
  degraded: {
    label: 'Degraded',
    colorClass: 'text-amber-600 dark:text-[#F59E0B]',
    Icon: AlertTriangle,
  },
  paused: {
    label: 'Paused',
    colorClass: 'text-[#52645D] dark:text-[#64748B]',
    Icon: PauseCircle,
  },
  pending: {
    label: 'Pending',
    colorClass: 'text-sky-600 dark:text-[#38BDF8]',
    Icon: Clock,
  },
  unknown: {
    label: 'Insufficient Data',
    colorClass: 'text-[#52645D] dark:text-[#64748B]',
    Icon: HelpCircle,
  },
};

export function MonitorStatusText({ status, className }: { status: MonitorStatus; className?: string }) {
  const meta = MONITOR_META[status] || MONITOR_META.unknown;
  const Icon = meta.Icon;
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap', meta.colorClass, className)}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

const INCIDENT_META: Record<IncidentStatus, { label: string; colorClass: string }> = {
  investigating: { label: 'Investigating', colorClass: 'text-red-600 dark:text-[#EF4444]' },
  identified: { label: 'Identified', colorClass: 'text-amber-600 dark:text-[#F59E0B]' },
  monitoring: { label: 'Monitoring', colorClass: 'text-sky-600 dark:text-[#38BDF8]' },
  resolved: { label: 'Resolved', colorClass: 'text-[#047857] dark:text-[#22C55E]' },
};

export function IncidentStatusText({ status }: { status: IncidentStatus }) {
  const meta = INCIDENT_META[status];
  return (
    <span className={cn('text-xs font-medium whitespace-nowrap', meta.colorClass)}>
      {meta.label}
    </span>
  );
}
