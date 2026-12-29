import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw, SearchX } from 'lucide-react';
import { BrandMark } from '../../components/common/BrandMark';
import { PublicStatusView } from '../../components/status/PublicStatusView';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { DEMO_INCIDENTS, DEMO_MAINTENANCE, DEMO_STATUS_PAGE } from '../../lib/demoData';
import { IS_API_CONFIGURED } from '../../lib/api';
import { fetchPublicStatusPage } from '../../lib/statusPages';
import { formatIST } from '../../lib/utils';
import type { PublicOverallStatus, PublicStatusPayload } from '../../types';

function buildPreviewPayload(slug?: string): PublicStatusPayload {
  const nowIso = new Date().toISOString();
  const components = DEMO_STATUS_PAGE.components.map((comp, idx) => {
    const mappedStatus =
      comp.status === 'online'
        ? 'operational'
        : comp.status === 'degraded'
        ? 'degraded'
        : comp.status === 'offline'
        ? 'major_outage'
        : 'insufficient_data';

    const dailyBars90d = comp.dailyBars.map((bar) => ({
      date: bar.date,
      status: bar.status,
      uptimePercent:
        bar.status === 'unknown'
          ? null
          : bar.status === 'up'
          ? 100
          : bar.status === 'degraded'
          ? 96.5
          : 40,
      checks: bar.status === 'unknown' ? 0 : 288,
    }));

    const known90 = dailyBars90d.filter((b) => b.checks > 0);
    const known30 = dailyBars90d.slice(-30).filter((b) => b.checks > 0);

    return {
      id: comp.id,
      name: comp.name,
      description: comp.description,
      groupName: idx < 2 ? 'Core Services' : 'Edge & Delivery',
      sortOrder: idx,
      status: mappedStatus as PublicStatusPayload['components'][number]['status'],
      uptime30d: comp.uptime90d,
      coverage30d: known30.length ? Number(((known30.length / 30) * 100).toFixed(1)) : 0,
      uptime90d: comp.uptime90d,
      coverage90d: known90.length ? Number(((known90.length / 90) * 100).toFixed(1)) : 0,
      avgResponseMs: comp.status === 'degraded' ? 1180 : comp.status === 'offline' ? null : 210,
      lastResponseMs: comp.status === 'degraded' ? 1180 : comp.status === 'offline' ? null : 196,
      hasSufficientData: known90.length > 0,
      lastCheckedAt: nowIso,
      dailyBars90d,
    };
  });

  const overallStatus: PublicOverallStatus = components.some((c) => c.status === 'major_outage')
    ? 'partial_outage'
    : components.some((c) => c.status === 'degraded')
    ? 'degraded'
    : 'operational';

  const toPublicIncident = (inc: (typeof DEMO_INCIDENTS)[number]) => ({
    id: inc.id,
    componentName: inc.monitorName,
    title: inc.title,
    status: inc.status,
    severity: inc.severity,
    summary: inc.resolutionNotes || 'Public demonstration incident entry.',
    startedAt: inc.startedAt,
    resolvedAt: inc.resolvedAt,
    durationMinutes: inc.durationMinutes,
    updates: inc.updates.map((u) => ({
      id: u.id,
      status: u.status,
      message: u.message,
      createdAt: u.createdAt,
    })),
  });

  return {
    slug: slug || DEMO_STATUS_PAGE.slug,
    title: DEMO_STATUS_PAGE.title,
    description: DEMO_STATUS_PAGE.description,
    logoLabel: DEMO_STATUS_PAGE.logoLabel,
    logoUrl: '',
    accentColor: '#10B981',
    brandBgColor: '',
    theme: DEMO_STATUS_PAGE.theme,
    isPublic: true,
    overallStatus,
    lastUpdatedAt: nowIso,
    lastUpdatedIst: formatIST(nowIso),
    components,
    activeIncidents: DEMO_INCIDENTS.filter((i) => i.status !== 'resolved').map(toPublicIncident),
    resolvedIncidents: DEMO_INCIDENTS.filter((i) => i.status === 'resolved').map(toPublicIncident),
    maintenanceWindows: DEMO_MAINTENANCE.map((mw) => ({
      id: mw.id,
      title: mw.title,
      description: mw.description,
      startsAt: mw.startsAt,
      endsAt: mw.endsAt,
      status: mw.status,
    })),
  };
}

export function PublicStatusPage() {
  const { slug = '' } = useParams();
  const { mode } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const normalizedSlug = slug.trim().toLowerCase();
  const query = useQuery({
    queryKey: ['public-status', normalizedSlug],
    queryFn: () => fetchPublicStatusPage(normalizedSlug),
    enabled: Boolean(normalizedSlug) && IS_API_CONFIGURED,
    retry: false,
    refetchInterval: 60_000,
    staleTime: 15_000,
  });

  const previewPayload = useMemo(() => buildPreviewPayload(normalizedSlug), [normalizedSlug]);

  if (!normalizedSlug) {
    return (
      <div className="min-h-screen bg-[#F4F7F6] dark:bg-[#080D12] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-8 text-center space-y-4">
          <BrandMark className="w-8 h-8 mx-auto" />
          <h1 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            Invalid status page URL
          </h1>
          <p className="text-sm text-slate-500">
            No status page slug was provided in this address.
          </p>
          <Link
            to="/"
            className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium transition-colors"
          >
            Return home
          </Link>
        </div>
      </div>
    );
  }

  // If the backend API is not configured, show clearly labeled Preview Mode demo data
  if (!IS_API_CONFIGURED && mode === 'preview') {
    return (
      <PublicStatusView
        payload={previewPayload}
        isPreviewBanner
        previewNotice={`Preview Mode sample for /status/${normalizedSlug}. Connect the Django backend (VITE_API_ORIGIN) to display live public monitoring data.`}
        onToggleTheme={toggleTheme}
        currentTheme={theme}
      />
    );
  }

  if (query.isLoading) {
    return (
      <div className="min-h-screen bg-[#F4F7F6] dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]">
        <header className="border-b border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218]">
          <div className="max-w-4xl mx-auto px-5 h-16 flex items-center gap-2.5">
            <BrandMark className="w-6 h-6 shrink-0" />
            <div className="h-4 w-36 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
          </div>
        </header>
        <main className="max-w-4xl mx-auto px-5 py-10 space-y-6">
          <div className="h-20 rounded-xl bg-slate-200/80 dark:bg-slate-800/60 animate-pulse" />
          <div className="h-64 rounded-xl bg-slate-200/80 dark:bg-slate-800/60 animate-pulse" />
        </main>
      </div>
    );
  }

  if (query.data?.status === 200 && query.data.data) {
    return (
      <PublicStatusView
        payload={query.data.data}
        onToggleTheme={toggleTheme}
        currentTheme={theme}
      />
    );
  }

  // Honest 404 for unknown or unpublished status pages (never substitute demo data)
  if (query.data?.status === 404) {
    return (
      <div className="min-h-screen bg-[#F4F7F6] dark:bg-[#080D12] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-8 text-center space-y-4">
          <SearchX className="w-8 h-8 mx-auto text-slate-400" aria-hidden="true" />
          <h1 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            Status page not found
          </h1>
          <p className="text-sm text-slate-500">
            The status page <span className="font-mono-tabular">/status/{normalizedSlug}</span> does not exist or has not been published yet.
          </p>
          <Link
            to="/"
            className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium transition-colors"
          >
            Back to Website Pulse Check
          </Link>
        </div>
      </div>
    );
  }

  // Rate limit or backend error
  const errorText =
    query.data?.error ||
    (query.error instanceof Error ? query.error.message : 'Unable to reach the status page service.');

  return (
    <div className="min-h-screen bg-[#F4F7F6] dark:bg-[#080D12] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-8 text-center space-y-4">
        <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" aria-hidden="true" />
        <h1 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">
          {query.data?.status === 429 ? 'Rate limit reached' : 'Unable to load status page'}
        </h1>
        <p className="text-sm text-slate-500">{errorText}</p>
        <button
          type="button"
          onClick={() => query.refetch()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium transition-colors cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Try again
        </button>
      </div>
    </div>
  );
}
