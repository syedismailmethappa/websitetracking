import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { PublicStatusView } from '../../components/status/PublicStatusView';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { apiRequest, ApiError } from '../../lib/api';
import { DEMO_STATUS_PAGE } from '../../lib/demoData';
import {
  createStatusPage,
  deleteStatusPage,
  fetchStatusPagePreview,
  fetchStatusPages,
  isValidSlug,
  sanitizeHexColor,
  sanitizeLogoUrl,
  sanitizeSlugInput,
  setStatusPagePublished,
  updateStatusPage,
  type StatusPageComponentInput,
  type StatusPageWriteInput,
} from '../../lib/statusPages';
import { formatIST } from '../../lib/utils';
import type { PublicStatusPayload, StatusPageConfig } from '../../types';

interface MonitorSummary {
  id: string;
  name: string;
  status: string;
  monitor_type?: string;
}

interface EditorState {
  editingId: string | null;
  title: string;
  slug: string;
  slugTouched: boolean;
  description: string;
  logoLabel: string;
  logoUrl: string;
  accentColor: string;
  brandBgColor: string;
  theme: 'dark' | 'light' | 'system';
  isPublic: boolean;
  components: Array<StatusPageComponentInput & { monitorName: string }>;
}

const DEFAULT_EDITOR: EditorState = {
  editingId: null,
  title: '',
  slug: '',
  slugTouched: false,
  description: '',
  logoLabel: '',
  logoUrl: '',
  accentColor: '#10B981',
  brandBgColor: '',
  theme: 'dark',
  isPublic: false,
  components: [],
};

function buildEditorFromPage(page: StatusPageConfig): EditorState {
  return {
    editingId: page.id,
    title: page.title,
    slug: page.slug,
    slugTouched: true,
    description: page.description,
    logoLabel: page.logoLabel || page.title,
    logoUrl: page.logoUrl || '',
    accentColor: sanitizeHexColor(page.accentColor, '#10B981'),
    brandBgColor: page.brandBgColor || '',
    theme: page.theme || 'dark',
    isPublic: page.isPublic,
    components: [...page.components]
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((c, idx) => ({
        monitor_id: c.monitorId || '',
        monitorName: c.monitorName || c.name,
        display_name: c.name,
        description: c.description || '',
        group_name: c.groupName || 'Core Services',
        sort_order: idx,
        is_visible: c.isVisible !== false,
      }))
      .filter((c) => Boolean(c.monitor_id)),
  };
}

export function StatusPagesAdminPage() {
  const { activeWorkspace, mode } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const queryClient = useQueryClient();

  const workspaceId = activeWorkspace?.id ?? null;
  const isLive = mode === 'live' && Boolean(workspaceId);
  const canManage =
    isLive && (activeWorkspace?.role === 'owner' || activeWorkspace?.role === 'admin');

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );
  const [previewPayload, setPreviewPayload] = useState<PublicStatusPayload | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);

  const pagesQuery = useQuery({
    queryKey: ['status-pages', workspaceId],
    queryFn: () => fetchStatusPages(workspaceId),
    enabled: isLive,
  });

  const monitorsQuery = useQuery({
    queryKey: ['monitors-for-status-pages', workspaceId],
    queryFn: async () => {
      const data = await apiRequest<MonitorSummary[] | { results: MonitorSummary[] }>(
        '/api/v1/monitors/',
        { workspaceId }
      );
      return Array.isArray(data) ? data : data.results ?? [];
    },
    enabled: isLive,
  });

  const pages = isLive ? pagesQuery.data ?? [] : [DEMO_STATUS_PAGE];
  const monitors = monitorsQuery.data ?? [];

  const availableMonitorsToAdd = useMemo(() => {
    if (!editor) return [];
    const selected = new Set(editor.components.map((c) => c.monitor_id));
    return monitors.filter((m) => !selected.has(m.id));
  }, [editor, monitors]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['status-pages', workspaceId] });
  };

  const saveMutation = useMutation({
    mutationFn: async (state: EditorState) => {
      const payload: StatusPageWriteInput = {
        title: state.title.trim(),
        slug: sanitizeSlugInput(state.slug),
        description: state.description.trim(),
        logo_label: (state.logoLabel || state.title).trim(),
        logo_url: sanitizeLogoUrl(state.logoUrl),
        accent_color: sanitizeHexColor(state.accentColor, '#10B981'),
        brand_bg_color: state.brandBgColor.trim()
          ? sanitizeHexColor(state.brandBgColor, '')
          : '',
        theme: state.theme,
        is_public: state.isPublic,
        component_configs: state.components.map((c, idx) => ({
          monitor_id: c.monitor_id,
          display_name: c.display_name.trim() || c.monitorName,
          description: c.description.trim(),
          group_name: c.group_name.trim() || 'Core Services',
          sort_order: idx,
          is_visible: c.is_visible,
        })),
      };
      if (state.editingId) {
        return updateStatusPage(state.editingId, payload, workspaceId);
      }
      return createStatusPage(payload, workspaceId);
    },
    onSuccess: (saved) => {
      invalidate();
      setEditor(null);
      setFormError(null);
      setBannerMsg({
        kind: 'success',
        text: `Saved status page "${saved.title}" (/status/${saved.slug}).`,
      });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
          ? err.message
          : 'Failed to save status page.';
      setFormError(msg);
    },
  });

  const publishMutation = useMutation({
    mutationFn: ({ id, publish }: { id: string; publish: boolean }) =>
      setStatusPagePublished(id, publish, workspaceId),
    onSuccess: (updated) => {
      invalidate();
      setBannerMsg({
        kind: 'success',
        text: updated.isPublic
          ? `"${updated.title}" is now published at /status/${updated.slug}.`
          : `"${updated.title}" has been unpublished and returns 404 publicly.`,
      });
    },
    onError: (err) => {
      setBannerMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to update publish state.',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteStatusPage(id, workspaceId),
    onSuccess: () => {
      invalidate();
      setConfirmDeleteId(null);
      setBannerMsg({ kind: 'success', text: 'Status page deleted.' });
    },
    onError: (err) => {
      setConfirmDeleteId(null);
      setBannerMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to delete status page.',
      });
    },
  });

  const handleOpenPreview = async (page: StatusPageConfig) => {
    if (!isLive) return;
    setPreviewLoadingId(page.id);
    setBannerMsg(null);
    try {
      const data = await fetchStatusPagePreview(page.id, workspaceId);
      setPreviewPayload(data);
    } catch (err) {
      setBannerMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to load status page preview.',
      });
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const handleCopyUrl = async (page: StatusPageConfig) => {
    const fullUrl = `${window.location.origin}/status/${page.slug}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedId(page.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === page.id ? null : curr)), 2000);
    } catch {
      setBannerMsg({ kind: 'error', text: `Copy failed. Public URL: ${fullUrl}` });
    }
  };

  const handleSubmitEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    setFormError(null);
    if (!editor.title.trim()) {
      setFormError('Page name is required.');
      return;
    }
    const cleanSlug = sanitizeSlugInput(editor.slug);
    if (!isValidSlug(cleanSlug)) {
      setFormError('Slug must be 2–102 lowercase letters, numbers, or hyphens.');
      return;
    }
    if (editor.logoUrl.trim() && !sanitizeLogoUrl(editor.logoUrl)) {
      setFormError('Logo URL must start with https:// or http://.');
      return;
    }
    if (!/^#[0-9A-Fa-f]{6}$/.test(editor.accentColor.trim())) {
      setFormError('Accent color must be a 6-digit hex color (e.g. #10B981).');
      return;
    }
    if (editor.brandBgColor.trim() && !/^#[0-9A-Fa-f]{6}$/.test(editor.brandBgColor.trim())) {
      setFormError('Brand background color must be empty or a 6-digit hex color.');
      return;
    }
    saveMutation.mutate(editor);
  };

  const moveComponent = (index: number, delta: -1 | 1) => {
    setEditor((prev) => {
      if (!prev) return prev;
      const target = index + delta;
      if (target < 0 || target >= prev.components.length) return prev;
      const next = [...prev.components];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return { ...prev, components: next };
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            Public Status Pages
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Share real availability without exposing private URLs, IPs, credentials, or internal logs.
            {activeWorkspace ? ` · Plan limit: ${activeWorkspace.statusPageLimit} page(s)` : ''}
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setEditor({ ...DEFAULT_EDITOR });
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            New Status Page
          </button>
        )}
      </div>

      {!isLive && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          Preview Mode is read-only. Sign in with the connected Django backend to create, customize, preview, or publish status pages.
        </div>
      )}

      {isLive && !canManage && (
        <div className="rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-slate-50 dark:bg-slate-900/50 px-4 py-3 text-xs text-[#52645D] dark:text-[#94A3B8]">
          Your workspace role (<span className="capitalize">{activeWorkspace?.role}</span>) has read-only access. Only workspace Owners and Admins can modify or publish status pages.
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

      {isLive && pagesQuery.isLoading ? (
        <div className="h-44 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] animate-pulse" />
      ) : isLive && pagesQuery.isError ? (
        <div className="rounded-xl border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-5 text-xs text-red-800 dark:text-red-200">
          Failed to load status pages:{' '}
          {pagesQuery.error instanceof Error ? pagesQuery.error.message : 'Unknown error'}
        </div>
      ) : pages.length === 0 ? (
        <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-10 text-center space-y-3">
          <Globe className="w-7 h-7 mx-auto text-slate-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            No status pages yet
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Create a public status page, choose which monitors to share, group services clearly, and preview before publishing.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {pages.map((page) => {
            const visibleCount = page.components.filter((c) => c.isVisible !== false).length;
            return (
              <div
                key={page.id}
                className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: sanitizeHexColor(page.accentColor, '#10B981') }}
                        aria-hidden="true"
                      />
                      <h3 className="text-base font-semibold text-[#10241D] dark:text-[#F8FAFC] truncate">
                        {page.title}
                      </h3>
                    </div>
                    <p className="text-xs font-mono-tabular text-slate-500">
                      /status/{page.slug} ·{' '}
                      <span
                        className={
                          page.isPublic
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : 'text-amber-600 dark:text-amber-400 font-medium'
                        }
                      >
                        {page.isPublic ? 'Published' : 'Draft (Unpublished)'}
                      </span>{' '}
                      · {visibleCount} visible service{visibleCount === 1 ? '' : 's'}
                      {page.updatedAt ? ` · Updated ${formatIST(page.updatedAt)}` : ''}
                    </p>
                    {page.description && (
                      <p className="text-xs text-[#52645D] dark:text-[#94A3B8] pt-0.5">
                        {page.description}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isLive && (
                      <button
                        type="button"
                        disabled={previewLoadingId === page.id}
                        onClick={() => handleOpenPreview(page)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        {previewLoadingId === page.id ? 'Loading…' : 'Preview'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopyUrl(page)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {copiedId === page.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          Copy URL
                        </>
                      )}
                    </button>

                    {(page.isPublic || !isLive) && (
                      <Link
                        to={`/status/${page.slug}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors whitespace-nowrap"
                      >
                        Open
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>
                    )}

                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setFormError(null);
                            setEditor(buildEditorFromPage(page));
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={publishMutation.isPending}
                          onClick={() =>
                            publishMutation.mutate({ id: page.id, publish: !page.isPublic })
                          }
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                            page.isPublic
                              ? 'border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10'
                              : 'bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white'
                          }`}
                        >
                          {page.isPublic ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                              Unpublish
                            </>
                          ) : (
                            <>
                              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                              Publish
                            </>
                          )}
                        </button>
                        {confirmDeleteId === page.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deleteMutation.isPending}
                              onClick={() => deleteMutation.mutate(page.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                            >
                              Confirm delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs text-[#52645D] dark:text-[#94A3B8] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(page.id)}
                            aria-label={`Delete ${page.title}`}
                            className="p-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:border-red-500/40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {page.components.length > 0 && (
                  <div className="border-t border-[#DDE7E3] dark:border-[#1D2B35] pt-3 divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
                    {page.components.map((comp) => (
                      <div
                        key={comp.id}
                        className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-[#10241D] dark:text-[#F8FAFC]">
                            {comp.name}
                          </span>
                          <span className="text-slate-500 ml-2">
                            {comp.groupName || 'Core Services'}
                          </span>
                        </div>
                        <span className="text-slate-500 font-mono-tabular">
                          {comp.isVisible === false ? 'Hidden' : 'Visible'}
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

      {/* Create / Edit Modal */}
      {editor && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="status-page-editor-title"
        >
          <form
            onSubmit={handleSubmitEditor}
            className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-[#DDE7E3] dark:border-[#1D2B35] flex items-center justify-between">
              <h3
                id="status-page-editor-title"
                className="text-base font-semibold text-[#10241D] dark:text-[#F8FAFC]"
              >
                {editor.editingId ? 'Edit Status Page' : 'Create Status Page'}
              </h3>
              <button
                type="button"
                onClick={() => setEditor(null)}
                aria-label="Close editor"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-2.5 text-xs text-red-800 dark:text-red-200"
                >
                  {formError}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-4">
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Page name</span>
                  <input
                    type="text"
                    required
                    value={editor.title}
                    onChange={(e) => {
                      const nextTitle = e.target.value;
                      setEditor((prev) =>
                        prev
                          ? {
                              ...prev,
                              title: nextTitle,
                              slug: prev.slugTouched ? prev.slug : sanitizeSlugInput(nextTitle),
                              logoLabel: prev.logoLabel || '',
                            }
                          : prev
                      );
                    }}
                    placeholder="Acme Cloud Status"
                    className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                  />
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                    Public URL slug
                  </span>
                  <input
                    type="text"
                    required
                    value={editor.slug}
                    onChange={(e) =>
                      setEditor((prev) =>
                        prev
                          ? {
                              ...prev,
                              slug: sanitizeSlugInput(e.target.value),
                              slugTouched: true,
                            }
                          : prev
                      )
                    }
                    placeholder="acme-cloud"
                    className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]"
                  />
                  <span className="block text-[11px] text-slate-500 font-mono-tabular">
                    /status/{editor.slug || 'your-slug'}
                  </span>
                </label>
              </div>

              <label className="block space-y-1.5 text-xs">
                <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Description</span>
                <textarea
                  rows={2}
                  value={editor.description}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, description: e.target.value } : prev))
                  }
                  placeholder="Real-time availability for public customer services."
                  className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                />
              </label>

              <div className="grid sm:grid-cols-2 gap-4">
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Logo label</span>
                  <input
                    type="text"
                    value={editor.logoLabel}
                    onChange={(e) =>
                      setEditor((prev) => (prev ? { ...prev, logoLabel: e.target.value } : prev))
                    }
                    placeholder="Acme Cloud"
                    className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                  />
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                    Logo URL (optional https://)
                  </span>
                  <input
                    type="url"
                    value={editor.logoUrl}
                    onChange={(e) =>
                      setEditor((prev) => (prev ? { ...prev, logoUrl: e.target.value } : prev))
                    }
                    placeholder="https://example.com/logo.png"
                    className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                  />
                </label>
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                    Accent color
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={sanitizeHexColor(editor.accentColor, '#10B981')}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, accentColor: e.target.value.toUpperCase() } : prev
                        )
                      }
                      className="w-9 h-9 rounded border border-[#DDE7E3] dark:border-[#1D2B35] bg-transparent cursor-pointer"
                    />
                    <input
                      type="text"
                      value={editor.accentColor}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev ? { ...prev, accentColor: e.target.value } : prev
                        )
                      }
                      placeholder="#10B981"
                      className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]"
                    />
                  </div>
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                    Brand tint (optional hex)
                  </span>
                  <input
                    type="text"
                    value={editor.brandBgColor}
                    onChange={(e) =>
                      setEditor((prev) =>
                        prev ? { ...prev, brandBgColor: e.target.value } : prev
                      )
                    }
                    placeholder="#0B1218"
                    className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]"
                  />
                </label>

                <label className="space-y-1.5 text-xs">
                  <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">
                    Default theme
                  </span>
                  <select
                    value={editor.theme}
                    onChange={(e) =>
                      setEditor((prev) =>
                        prev
                          ? { ...prev, theme: e.target.value as 'dark' | 'light' | 'system' }
                          : prev
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
                  >
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                    <option value="system">System</option>
                  </select>
                </label>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-[#10241D] dark:text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editor.isPublic}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, isPublic: e.target.checked } : prev))
                  }
                  className="rounded border-slate-300 dark:border-slate-600"
                />
                Publish immediately (uncheck to keep as draft and preview first)
              </label>

              {/* Public Services Selection & Ordering */}
              <div className="space-y-3 pt-4 border-t border-[#DDE7E3] dark:border-[#1D2B35]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                      Public Services & Groups
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Only selected services appear publicly. Monitor URLs, headers, and credentials are never exposed.
                    </p>
                  </div>
                  {availableMonitorsToAdd.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const mon = availableMonitorsToAdd.find((m) => m.id === e.target.value);
                        if (!mon) return;
                        setEditor((prev) =>
                          prev
                            ? {
                                ...prev,
                                components: [
                                  ...prev.components,
                                  {
                                    monitor_id: mon.id,
                                    monitorName: mon.name,
                                    display_name: mon.name,
                                    description: '',
                                    group_name: 'Core Services',
                                    sort_order: prev.components.length,
                                    is_visible: true,
                                  },
                                ],
                              }
                            : prev
                        );
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-xs text-[#10241D] dark:text-[#F8FAFC]"
                    >
                      <option value="">+ Add monitor…</option>
                      {availableMonitorsToAdd.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {editor.components.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    {monitors.length === 0
                      ? 'No monitors in this workspace yet. Add monitors first to expose them on this status page.'
                      : 'Select monitors above to display them on this status page.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {editor.components.map((comp, idx) => (
                      <div
                        key={comp.monitor_id}
                        className="rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#080D12]/70 p-3 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#10241D] dark:text-[#CBD5E1]">
                            {idx + 1}. {comp.monitorName}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#52645D] dark:text-[#94A3B8] mr-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={comp.is_visible}
                                onChange={(e) =>
                                  setEditor((prev) => {
                                    if (!prev) return prev;
                                    const next = [...prev.components];
                                    next[idx] = { ...next[idx], is_visible: e.target.checked };
                                    return { ...prev, components: next };
                                  })
                                }
                              />
                              Visible
                            </label>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveComponent(idx, -1)}
                              aria-label="Move service up"
                              className="p-1 rounded border border-[#DDE7E3] dark:border-[#1D2B35] text-slate-500 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === editor.components.length - 1}
                              onClick={() => moveComponent(idx, 1)}
                              aria-label="Move service down"
                              className="p-1 rounded border border-[#DDE7E3] dark:border-[#1D2B35] text-slate-500 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEditor((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        components: prev.components.filter((_, i) => i !== idx),
                                      }
                                    : prev
                                )
                              }
                              aria-label="Remove service"
                              className="p-1 rounded border border-[#DDE7E3] dark:border-[#1D2B35] text-slate-500 hover:text-red-500 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div className="grid sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            value={comp.display_name}
                            onChange={(e) =>
                              setEditor((prev) => {
                                if (!prev) return prev;
                                const next = [...prev.components];
                                next[idx] = { ...next[idx], display_name: e.target.value };
                                return { ...prev, components: next };
                              })
                            }
                            placeholder="Public display name"
                            className="px-2.5 py-1.5 rounded border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] text-xs text-[#10241D] dark:text-[#F8FAFC]"
                          />
                          <input
                            type="text"
                            value={comp.group_name}
                            onChange={(e) =>
                              setEditor((prev) => {
                                if (!prev) return prev;
                                const next = [...prev.components];
                                next[idx] = { ...next[idx], group_name: e.target.value };
                                return { ...prev, components: next };
                              })
                            }
                            placeholder="Group name"
                            className="px-2.5 py-1.5 rounded border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] text-xs text-[#10241D] dark:text-[#F8FAFC]"
                          />
                          <input
                            type="text"
                            value={comp.description}
                            onChange={(e) =>
                              setEditor((prev) => {
                                if (!prev) return prev;
                                const next = [...prev.components];
                                next[idx] = { ...next[idx], description: e.target.value };
                                return { ...prev, components: next };
                              })
                            }
                            placeholder="Short public description"
                            className="px-2.5 py-1.5 rounded border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] text-xs text-[#10241D] dark:text-[#F8FAFC]"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-[#DDE7E3] dark:border-[#1D2B35] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditor(null)}
                className="px-4 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saveMutation.isPending}
                className="px-4 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
              >
                {saveMutation.isPending
                  ? 'Saving…'
                  : editor.editingId
                  ? 'Save changes'
                  : 'Create status page'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Preview Modal */}
      {previewPayload && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Status page preview"
        >
          <div className="w-full max-w-5xl h-[90vh] flex flex-col rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] truncate">
                Preview: /status/{previewPayload.slug}
              </span>
              <button
                type="button"
                onClick={() => setPreviewPayload(null)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                Close preview
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <PublicStatusView
                payload={previewPayload}
                isPreviewBanner
                previewNotice="Preview mode — unpublished changes and drafts are only visible to workspace members."
                onToggleTheme={toggleTheme}
                currentTheme={theme}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
