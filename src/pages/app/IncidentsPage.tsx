import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Calendar, MessageSquarePlus, Plus, Trash2, X } from 'lucide-react';
import { IncidentStatusText } from '../../components/common/StatusText';
import { useAuth } from '../../contexts/AuthContext';
import { apiRequest, ApiError } from '../../lib/api';
import { DEMO_INCIDENTS, DEMO_MAINTENANCE } from '../../lib/demoData';
import {
  createMaintenanceWindow,
  deleteMaintenanceWindow,
  fetchIncidents,
  fetchMaintenanceWindows,
  postIncidentUpdate,
} from '../../lib/statusPages';
import { formatDuration, formatIST } from '../../lib/utils';
import type { IncidentStatus } from '../../types';

interface MonitorOption {
  id: string;
  name: string;
}

interface UpdateDraft {
  incidentId: string;
  status: IncidentStatus;
  message: string;
  publicSummary: string;
  isPublic: boolean;
}

export interface IncidentTroubleshootSeed {
  errorKey: string;
  summary: string;
}

function guessErrorKey(title: string, details: string): string {
  const hay = `${title} ${details}`.toLowerCase();
  if (hay.includes('502')) return '502';
  if (hay.includes('503')) return '503';
  if (hay.includes('500')) return '500';
  if (hay.includes('timeout') || hay.includes('timed out')) return 'timeout';
  if (hay.includes('dns') || hay.includes('nxdomain') || hay.includes('resolve')) return 'dns';
  if (hay.includes('ssl') || hay.includes('tls') || hay.includes('certificate')) return 'ssl';
  if (hay.includes('401') || hay.includes('403') || hay.includes('auth')) return '401';
  return '502';
}

export function IncidentsPage({
  onTroubleshoot,
}: {
  onTroubleshoot?: (seed: IncidentTroubleshootSeed) => void;
} = {}) {
  const { activeWorkspace, mode } = useAuth();
  const queryClient = useQueryClient();

  const workspaceId = activeWorkspace?.id ?? null;
  const isLive = mode === 'live' && Boolean(workspaceId);
  const canManage =
    isLive && (activeWorkspace?.role === 'owner' || activeWorkspace?.role === 'admin');

  const [filter, setFilter] = useState<'all' | 'active' | IncidentStatus>('all');
  const [bannerMsg, setBannerMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );
  const [updateDraft, setUpdateDraft] = useState<UpdateDraft | null>(null);
  const [showMaintenanceForm, setShowMaintenanceForm] = useState(false);
  const [confirmDeleteMwId, setConfirmDeleteMwId] = useState<string | null>(null);

  const [mwTitle, setMwTitle] = useState('');
  const [mwDescription, setMwDescription] = useState('');
  const [mwStartsAt, setMwStartsAt] = useState('');
  const [mwEndsAt, setMwEndsAt] = useState('');
  const [mwStatus, setMwStatus] = useState<'scheduled' | 'active' | 'completed'>('scheduled');
  const [mwIsPublic, setMwIsPublic] = useState(true);
  const [mwMonitorIds, setMwMonitorIds] = useState<string[]>([]);

  const incidentsQuery = useQuery({
    queryKey: ['incidents', workspaceId],
    queryFn: () => fetchIncidents(workspaceId),
    enabled: isLive,
  });

  const maintenanceQuery = useQuery({
    queryKey: ['maintenance-windows', workspaceId],
    queryFn: () => fetchMaintenanceWindows(workspaceId),
    enabled: isLive,
  });

  const monitorsQuery = useQuery({
    queryKey: ['monitors-for-maintenance', workspaceId],
    queryFn: async () => {
      const data = await apiRequest<MonitorOption[] | { results: MonitorOption[] }>(
        '/api/v1/monitors/',
        { workspaceId }
      );
      return Array.isArray(data) ? data : data.results ?? [];
    },
    enabled: isLive && canManage,
  });

  const incidents = isLive ? incidentsQuery.data ?? [] : DEMO_INCIDENTS;
  const maintenanceWindows = isLive ? maintenanceQuery.data ?? [] : DEMO_MAINTENANCE;
  const monitorOptions = monitorsQuery.data ?? [];

  const filtered = incidents.filter((inc) => {
    if (filter === 'all') return true;
    if (filter === 'active') return inc.status !== 'resolved';
    return inc.status === filter;
  });

  const postUpdateMutation = useMutation({
    mutationFn: (draft: UpdateDraft) =>
      postIncidentUpdate(
        draft.incidentId,
        {
          status: draft.status,
          message: draft.message.trim(),
          is_public: draft.isPublic,
          ...(draft.publicSummary.trim() ? { public_summary: draft.publicSummary.trim() } : {}),
        },
        workspaceId
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['incidents', workspaceId] });
      setUpdateDraft(null);
      setBannerMsg({ kind: 'success', text: 'Incident update saved.' });
    },
    onError: (err) => {
      const text =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
          ? err.message
          : 'Failed to post incident update.';
      setBannerMsg({ kind: 'error', text });
    },
  });

  const createMwMutation = useMutation({
    mutationFn: () =>
      createMaintenanceWindow(
        {
          title: mwTitle.trim(),
          description: mwDescription.trim(),
          starts_at: new Date(mwStartsAt).toISOString(),
          ends_at: new Date(mwEndsAt).toISOString(),
          status: mwStatus,
          is_public: mwIsPublic,
          affected_monitor_ids: mwMonitorIds,
        },
        workspaceId
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['maintenance-windows', workspaceId] });
      setShowMaintenanceForm(false);
      setMwTitle('');
      setMwDescription('');
      setMwStartsAt('');
      setMwEndsAt('');
      setMwStatus('scheduled');
      setMwIsPublic(true);
      setMwMonitorIds([]);
      setBannerMsg({ kind: 'success', text: 'Maintenance window scheduled.' });
    },
    onError: (err) => {
      const text =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
          ? err.message
          : 'Failed to schedule maintenance window.';
      setBannerMsg({ kind: 'error', text });
    },
  });

  const deleteMwMutation = useMutation({
    mutationFn: (id: string) => deleteMaintenanceWindow(id, workspaceId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['maintenance-windows', workspaceId] });
      setConfirmDeleteMwId(null);
      setBannerMsg({ kind: 'success', text: 'Maintenance window deleted.' });
    },
    onError: (err) => {
      setConfirmDeleteMwId(null);
      setBannerMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete maintenance window.',
      });
    },
  });

  const handleSubmitUpdate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!updateDraft) return;
    if (!updateDraft.message.trim()) {
      setBannerMsg({ kind: 'error', text: 'Update message is required.' });
      return;
    }
    postUpdateMutation.mutate(updateDraft);
  };

  const handleSubmitMaintenance = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mwTitle.trim() || !mwStartsAt || !mwEndsAt) {
      setBannerMsg({ kind: 'error', text: 'Title, start time, and end time are required.' });
      return;
    }
    if (new Date(mwEndsAt).getTime() <= new Date(mwStartsAt).getTime()) {
      setBannerMsg({ kind: 'error', text: 'End time must be after start time.' });
      return;
    }
    createMwMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
          Incidents & Maintenance
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Publish sanitized status updates and maintenance windows. Raw AI analysis and internal error logs are never auto-exposed publicly.
        </p>
      </div>

      {!isLive && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          Preview Mode displays sample incidents and maintenance windows (read-only). Connect Django to manage live incidents and public updates.
        </div>
      )}

      {bannerMsg && (
        <div
          role={bannerMsg.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            bannerMsg.kind === 'error'
              ? 'border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-800 dark:text-red-200'
              : 'border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
          }`}
        >
          <span>{bannerMsg.text}</span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            aria-label="Dismiss message"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-[#DDE7E3]/70 dark:bg-[#17232D] w-fit">
        {(['all', 'active', 'investigating', 'identified', 'monitoring', 'resolved'] as const).map(
          (tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize cursor-pointer transition-colors ${
                filter === tab
                  ? 'bg-white dark:bg-[#111A22] text-[#10241D] dark:text-[#F8FAFC] shadow-xs'
                  : 'text-[#52645D] dark:text-[#94A3B8]'
              }`}
            >
              {tab}
            </button>
          )
        )}
      </div>

      {isLive && incidentsQuery.isLoading ? (
        <div className="h-44 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] animate-pulse" />
      ) : isLive && incidentsQuery.isError ? (
        <div className="rounded-xl border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-5 text-xs text-red-800 dark:text-red-200">
          Failed to load incidents:{' '}
          {incidentsQuery.error instanceof Error ? incidentsQuery.error.message : 'Unknown error'}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-8 text-center text-sm text-slate-500">
          No incidents match this filter.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((inc) => {
            const isUpdating = updateDraft?.incidentId === inc.id;
            return (
              <div
                key={inc.id}
                className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono-tabular uppercase">{inc.id.slice(0, 8)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{inc.monitorName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{inc.severity}</span>
                      <span aria-hidden="true">·</span>
                      <span>{inc.isPublic === false ? 'Internal only' : 'Public'}</span>
                    </div>
                    <h3 className="text-base font-semibold text-[#10241D] dark:text-[#F8FAFC] mt-1">
                      {inc.title}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <IncidentStatusText status={inc.status} />
                    {onTroubleshoot && (
                      <button
                        type="button"
                        onClick={() =>
                          onTroubleshoot({
                            errorKey: guessErrorKey(inc.title, inc.errorDetails || ''),
                            summary: `${inc.monitorName} — ${inc.title}${
                              inc.errorDetails ? `: ${inc.errorDetails}` : ''
                            }`.slice(0, 280),
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#047857]/35 dark:border-[#10B981]/35 text-xs font-medium text-[#047857] dark:text-[#10B981] hover:bg-[#10B981]/10 cursor-pointer whitespace-nowrap transition-colors"
                      >
                        <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                        Analyze with AI
                      </button>
                    )}
                    {canManage && !isUpdating && (
                      <button
                        type="button"
                        onClick={() =>
                          setUpdateDraft({
                            incidentId: inc.id,
                            status: inc.status,
                            message: '',
                            publicSummary: inc.publicSummary || '',
                            isPublic: inc.isPublic !== false,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer whitespace-nowrap"
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
                        Post update
                      </button>
                    )}
                  </div>
                </div>

                {inc.errorDetails && (
                  <p className="text-xs text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
                    <span className="text-slate-500 font-medium">Internal detail: </span>
                    {inc.errorDetails}
                  </p>
                )}

                {inc.publicSummary && (
                  <p className="text-xs text-cyan-700 dark:text-[#38BDF8] leading-relaxed">
                    <span className="font-medium">Public summary: </span>
                    {inc.publicSummary}
                  </p>
                )}

                <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] font-mono-tabular text-slate-500">
                  <span>Started: {formatIST(inc.startedAt)}</span>
                  <span>Duration: {formatDuration(inc.durationMinutes)}</span>
                  {inc.resolvedAt && <span>Resolved: {formatIST(inc.resolvedAt)}</span>}
                </div>

                {inc.resolutionNotes && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-300 border-t border-[#DDE7E3]/70 dark:border-[#1D2B35] pt-3">
                    Resolution note: {inc.resolutionNotes}
                  </p>
                )}

                {isUpdating && updateDraft && (
                  <form
                    onSubmit={handleSubmitUpdate}
                    className="border-t border-[#DDE7E3] dark:border-[#1D2B35] pt-4 space-y-3"
                  >
                    <div className="grid sm:grid-cols-2 gap-3">
                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                          Incident status
                        </span>
                        <select
                          value={updateDraft.status}
                          onChange={(e) =>
                            setUpdateDraft((prev) =>
                              prev ? { ...prev, status: e.target.value as IncidentStatus } : prev
                            )
                          }
                          className="w-full px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                        >
                          <option value="investigating">Investigating</option>
                          <option value="identified">Identified</option>
                          <option value="monitoring">Monitoring</option>
                          <option value="resolved">Resolved</option>
                        </select>
                      </label>

                      <label className="space-y-1 text-xs">
                        <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                          Sanitized public summary (optional)
                        </span>
                        <input
                          type="text"
                          value={updateDraft.publicSummary}
                          onChange={(e) =>
                            setUpdateDraft((prev) =>
                              prev ? { ...prev, publicSummary: e.target.value } : prev
                            )
                          }
                          placeholder="Brief customer-safe overview"
                          className="w-full px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                        />
                      </label>
                    </div>

                    <label className="block space-y-1 text-xs">
                      <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                        Update message
                      </span>
                      <textarea
                        rows={2}
                        required
                        value={updateDraft.message}
                        onChange={(e) =>
                          setUpdateDraft((prev) =>
                            prev ? { ...prev, message: e.target.value } : prev
                          )
                        }
                        placeholder="Describe current progress without internal credentials, IPs, or raw logs."
                        className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                      />
                    </label>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="inline-flex items-center gap-2 text-xs text-[#10241D] dark:text-[#CBD5E1] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={updateDraft.isPublic}
                          onChange={(e) =>
                            setUpdateDraft((prev) =>
                              prev ? { ...prev, isPublic: e.target.checked } : prev
                            )
                          }
                        />
                        Show this update on public status pages
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setUpdateDraft(null)}
                          className="px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs text-[#52645D] dark:text-[#94A3B8] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={postUpdateMutation.isPending}
                          className="px-3 py-1.5 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                        >
                          {postUpdateMutation.isPending ? 'Posting…' : 'Save update'}
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {inc.updates.length > 0 && (
                  <div className="border-t border-[#DDE7E3]/70 dark:border-[#1D2B35] pt-3 space-y-2">
                    {inc.updates.map((upd) => (
                      <div key={upd.id} className="text-xs flex flex-wrap justify-between gap-2">
                        <span className="text-[#10241D] dark:text-[#CBD5E1]">
                          <span className="font-medium capitalize">{upd.status}:</span>{' '}
                          {upd.message}
                          {upd.isPublic === false && (
                            <span className="ml-2 text-[11px] text-slate-500">(Internal)</span>
                          )}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-slate-400">
                          {upd.createdBy} · {formatIST(upd.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Planned Maintenance */}
      <div className="space-y-4 pt-4 border-t border-[#DDE7E3] dark:border-[#1D2B35]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            Planned Maintenance Windows
          </h3>
          {canManage && !showMaintenanceForm && (
            <button
              type="button"
              onClick={() => setShowMaintenanceForm(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Schedule maintenance
            </button>
          )}
        </div>

        {showMaintenanceForm && (
          <form
            onSubmit={handleSubmitMaintenance}
            className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-4"
          >
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Title</span>
                <input
                  type="text"
                  required
                  value={mwTitle}
                  onChange={(e) => setMwTitle(e.target.value)}
                  placeholder="Database minor version upgrade"
                  className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Status</span>
                <select
                  value={mwStatus}
                  onChange={(e) =>
                    setMwStatus(e.target.value as 'scheduled' | 'active' | 'completed')
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                >
                  <option value="scheduled">Scheduled</option>
                  <option value="active">Active</option>
                  <option value="completed">Completed</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                Public description
              </span>
              <textarea
                rows={2}
                value={mwDescription}
                onChange={(e) => setMwDescription(e.target.value)}
                placeholder="Expected impact and duration for customers."
                className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
              />
            </label>

            <div className="grid sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Starts at</span>
                <input
                  type="datetime-local"
                  required
                  value={mwStartsAt}
                  onChange={(e) => setMwStartsAt(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                />
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Ends at</span>
                <input
                  type="datetime-local"
                  required
                  value={mwEndsAt}
                  onChange={(e) => setMwEndsAt(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                />
              </label>
            </div>

            {monitorOptions.length > 0 && (
              <div className="space-y-1.5 text-xs">
                <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                  Affected services (optional)
                </span>
                <div className="flex flex-wrap gap-3">
                  {monitorOptions.map((m) => (
                    <label
                      key={m.id}
                      className="inline-flex items-center gap-1.5 text-xs text-[#52645D] dark:text-[#94A3B8] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={mwMonitorIds.includes(m.id)}
                        onChange={(e) =>
                          setMwMonitorIds((prev) =>
                            e.target.checked ? [...prev, m.id] : prev.filter((id) => id !== m.id)
                          )
                        }
                      />
                      {m.name}
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-[#10241D] dark:text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={mwIsPublic}
                  onChange={(e) => setMwIsPublic(e.target.checked)}
                />
                Show on public status pages
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowMaintenanceForm(false)}
                  className="px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs text-[#52645D] dark:text-[#94A3B8] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createMwMutation.isPending}
                  className="px-3.5 py-1.5 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  {createMwMutation.isPending ? 'Saving…' : 'Schedule window'}
                </button>
              </div>
            </div>
          </form>
        )}

        {maintenanceWindows.length === 0 ? (
          <p className="text-sm text-slate-500">No maintenance windows scheduled.</p>
        ) : (
          <div className="space-y-3">
            {maintenanceWindows.map((mw) => (
              <div
                key={mw.id}
                className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <Calendar
                    className="w-4 h-4 text-cyan-600 dark:text-[#38BDF8] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                      {mw.title}
                    </p>
                    {mw.description && (
                      <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-1">
                        {mw.description}
                      </p>
                    )}
                    <p className="text-xs font-mono-tabular text-slate-500 mt-2">
                      {formatIST(mw.startsAt)} — {formatIST(mw.endsAt)} · Status: {mw.status} ·{' '}
                      {mw.isPublic === false ? 'Internal only' : 'Public'}
                    </p>
                  </div>
                </div>

                {canManage &&
                  (confirmDeleteMwId === mw.id ? (
                    <div className="inline-flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={deleteMwMutation.isPending}
                        onClick={() => deleteMwMutation.mutate(mw.id)}
                        className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-medium cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteMwId(null)}
                        className="px-2 py-1 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs text-[#52645D] dark:text-[#94A3B8] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteMwId(mw.id)}
                      aria-label={`Delete ${mw.title}`}
                      className="p-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
