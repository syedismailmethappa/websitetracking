import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Send,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { ApiError, apiRequest } from '../../lib/api';
import { DEMO_INCIDENTS, DEMO_MONITORS } from '../../lib/demoData';
import {
  CSV_DATASET_OPTIONS,
  REPORT_TYPE_OPTIONS,
  fetchAuthenticatedReportBlob,
  fetchReportHistory,
  fetchReportPreview,
  sendReportPdfToTelegram,
  validateReportDateRange,
  type CsvDatasetType,
  type ExportReportType,
  type ReportPreviewData,
} from '../../lib/reports';
import { exportToCSV, formatDuration, formatIST } from '../../lib/utils';

interface MonitorOption {
  id: string;
  name: string;
}

function isoDateDaysAgo(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ReportsPage() {
  const { activeWorkspace, mode } = useAuth();
  const queryClient = useQueryClient();

  const workspaceId = activeWorkspace?.id ?? null;
  const isLive = mode === 'live' && Boolean(workspaceId);
  const canManage =
    isLive && (activeWorkspace?.role === 'owner' || activeWorkspace?.role === 'admin');

  const [reportType, setReportType] = useState<ExportReportType>('monthly');
  const [startDate, setStartDate] = useState<string>(() => isoDateDaysAgo(30));
  const [endDate, setEndDate] = useState<string>(() => isoDateDaysAgo(0));
  const [monitorId, setMonitorId] = useState<string>('');
  const [dataset, setDataset] = useState<CsvDatasetType>('summary');
  const [includeAi, setIncludeAi] = useState<boolean>(false);

  const [previewData, setPreviewData] = useState<ReportPreviewData | null>(null);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [pdfPreviewTitle, setPdfPreviewTitle] = useState<string>('');
  const [busyAction, setBusyAction] = useState<'preview' | 'pdf' | 'pdf-modal' | 'csv' | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    return () => {
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
    };
  }, [pdfPreviewUrl]);

  const selectedOption = REPORT_TYPE_OPTIONS.find((o) => o.value === reportType);

  const monitorsQuery = useQuery({
    queryKey: ['report-monitors', workspaceId],
    queryFn: async () => {
      const res = await apiRequest<MonitorOption[] | { results: MonitorOption[] }>(
        '/api/v1/monitors/',
        { workspaceId }
      );
      return Array.isArray(res) ? res : res.results ?? [];
    },
    enabled: isLive,
  });

  const historyQuery = useQuery({
    queryKey: ['report-history', workspaceId],
    queryFn: () => fetchReportHistory(workspaceId),
    enabled: isLive,
  });

  const monitors = monitorsQuery.data ?? [];
  const history = historyQuery.data ?? [];

  const handleReportTypeChange = (next: ExportReportType) => {
    setReportType(next);
    const opt = REPORT_TYPE_OPTIONS.find((o) => o.value === next);
    if (opt && next !== 'custom') {
      setEndDate(isoDateDaysAgo(0));
      setStartDate(isoDateDaysAgo(opt.defaultDays));
    }
    if (next === 'incidents') setDataset('incidents');
    else if (next === 'ssl_domain') setDataset('ssl_domain');
    else if (dataset === 'incidents' || dataset === 'ssl_domain') setDataset('summary');
  };

  const validateBeforeRun = (): string | null => {
    const dateErr = validateReportDateRange(startDate, endDate, 92);
    if (dateErr) return dateErr;
    if (reportType === 'monitor' && !monitorId) {
      return 'Please select a website or API monitor for an individual report.';
    }
    return null;
  };

  const currentParams = () => ({
    reportType,
    startDate,
    endDate,
    monitorId: monitorId || undefined,
    includeAi,
    dataset,
  });

  const handlePreviewData = async () => {
    setBanner(null);
    const err = validateBeforeRun();
    if (err) {
      setBanner({ kind: 'error', text: err });
      return;
    }
    if (!isLive) {
      setBanner({
        kind: 'error',
        text: 'Preview Mode cannot query live database records. Connect the Django backend to preview real reports.',
      });
      return;
    }
    setBusyAction('preview');
    try {
      const data = await fetchReportPreview(currentParams(), workspaceId);
      setPreviewData(data);
    } catch (e) {
      setBanner({
        kind: 'error',
        text: e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Unable to generate preview.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenPdfModal = async () => {
    setBanner(null);
    const err = validateBeforeRun();
    if (err) {
      setBanner({ kind: 'error', text: err });
      return;
    }
    if (!isLive) {
      setBanner({
        kind: 'error',
        text: 'Server-side ReportLab PDF preview requires the connected Django backend.',
      });
      return;
    }
    setBusyAction('pdf-modal');
    try {
      const { blob, filename } = await fetchAuthenticatedReportBlob(
        'pdf',
        { ...currentParams(), inline: true },
        workspaceId
      );
      if (pdfPreviewUrl) URL.revokeObjectURL(pdfPreviewUrl);
      setPdfPreviewUrl(URL.createObjectURL(blob));
      setPdfPreviewTitle(filename);
    } catch (e) {
      setBanner({
        kind: 'error',
        text: e instanceof Error ? e.message : 'Failed to load PDF preview.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPdf = async () => {
    setBanner(null);
    const err = validateBeforeRun();
    if (err) {
      setBanner({ kind: 'error', text: err });
      return;
    }
    if (!isLive) {
      setBanner({
        kind: 'error',
        text: 'PDF export is backed by Django (ReportLab). Connect the backend to download real PDF reports.',
      });
      return;
    }
    setBusyAction('pdf');
    try {
      const { blob, filename } = await fetchAuthenticatedReportBlob('pdf', currentParams(), workspaceId);
      triggerBlobDownload(blob, filename);
      setBanner({ kind: 'success', text: `Downloaded ${filename}.` });
      queryClient.invalidateQueries({ queryKey: ['report-history', workspaceId] });
    } catch (e) {
      setBanner({
        kind: 'error',
        text: e instanceof Error ? e.message : 'PDF download failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadCsv = async () => {
    setBanner(null);
    const err = validateBeforeRun();
    if (err) {
      setBanner({ kind: 'error', text: err });
      return;
    }
    if (!isLive) {
      // Formula-safe Preview Mode sample export (clearly labeled)
      exportToCSV(
        `pulsewatch-preview-${reportType}-sample.csv`,
        ['Service', 'Type', 'Status', 'Uptime 24h %', 'Uptime 7d %', 'Uptime 30d %', 'Coverage %', 'Note'],
        DEMO_MONITORS.map((m) => [
          m.name,
          m.type,
          m.status,
          m.uptime24h ?? 'Unobserved',
          m.uptime7d ?? 'Unobserved',
          m.uptime30d ?? 'Unobserved',
          m.coveragePercent,
          'Preview sample data',
        ])
      );
      setBanner({ kind: 'success', text: 'Downloaded Preview Mode sample CSV.' });
      return;
    }
    setBusyAction('csv');
    try {
      const { blob, filename, truncated } = await fetchAuthenticatedReportBlob(
        'csv',
        currentParams(),
        workspaceId
      );
      triggerBlobDownload(blob, filename);
      setBanner({
        kind: 'success',
        text: truncated
          ? `Downloaded ${filename} (row cap reached; narrow date range for complete check rows).`
          : `Downloaded ${filename}.`,
      });
      queryClient.invalidateQueries({ queryKey: ['report-history', workspaceId] });
    } catch (e) {
      setBanner({
        kind: 'error',
        text: e instanceof Error ? e.message : 'CSV download failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const telegramMutation = useMutation({
    mutationFn: () => sendReportPdfToTelegram(currentParams(), workspaceId),
    onSuccess: (run) => {
      queryClient.invalidateQueries({ queryKey: ['report-history', workspaceId] });
      setBanner({
        kind: 'success',
        text: `PDF report (${run.report_type}) delivered to Telegram for this workspace.`,
      });
    },
    onError: (e) => {
      queryClient.invalidateQueries({ queryKey: ['report-history', workspaceId] });
      setBanner({
        kind: 'error',
        text: e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Failed to send PDF to Telegram.',
      });
    },
  });

  const handleSendTelegram = () => {
    setBanner(null);
    const err = validateBeforeRun();
    if (err) {
      setBanner({ kind: 'error', text: err });
      return;
    }
    telegramMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">Reports & Exports</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Generate branded A4 PDF and formula-safe CSV reports from real monitoring records. Unobserved periods are excluded from uptime percentages.
        </p>
      </div>

      {!isLive && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          Preview Mode is read-only. Real PDF reports, live CSV exports, and Telegram PDF delivery require the connected Django backend.
        </div>
      )}

      {banner && (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            banner.kind === 'error'
              ? 'border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-800 dark:text-red-200'
              : 'border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Dismiss message"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Report Builder */}
      <section className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Report type</span>
            <select
              value={reportType}
              onChange={(e) => handleReportTypeChange(e.target.value as ExportReportType)}
              className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
            >
              {REPORT_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {selectedOption && (
              <span className="block text-[11px] text-slate-500">{selectedOption.description}</span>
            )}
          </label>

          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Monitor scope</span>
            <select
              value={monitorId}
              onChange={(e) => setMonitorId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]"
            >
              <option value="">
                {reportType === 'monitor' ? 'Select a monitor…' : 'All workspace services'}
              </option>
              {monitors.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">Start date</span>
            <input
              type="date"
              value={startDate}
              max={endDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]"
            />
          </label>

          <label className="space-y-1.5 text-xs">
            <span className="font-medium text-[#10241D] dark:text-[#CBD5E1]">End date</span>
            <input
              type="date"
              value={endDate}
              min={startDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] font-mono-tabular text-[#10241D] dark:text-[#F8FAFC]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#DDE7E3] dark:border-[#1D2B35]">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs text-[#10241D] dark:text-[#CBD5E1]">
              <span className="text-slate-500">CSV dataset:</span>
              <select
                value={dataset}
                onChange={(e) => setDataset(e.target.value as CsvDatasetType)}
                className="px-2.5 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#080D12] text-xs text-[#10241D] dark:text-[#F8FAFC]"
              >
                {CSV_DATASET_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-[#10241D] dark:text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={includeAi}
                onChange={(e) => setIncludeAi(e.target.checked)}
              />
              Include saved AI suggestions (clearly labeled)
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handlePreviewData}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              {busyAction === 'preview' ? 'Loading…' : 'Preview data'}
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleOpenPdfModal}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              {busyAction === 'pdf-modal' ? 'Rendering…' : 'PDF preview'}
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-cyan-500/40 text-cyan-700 dark:text-[#38BDF8] hover:bg-cyan-50 dark:hover:bg-cyan-500/10 text-xs font-medium cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              {busyAction === 'csv' ? 'Exporting…' : 'Download CSV'}
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {busyAction === 'pdf' ? 'Generating…' : 'Download PDF'}
            </button>

            {canManage && (
              <button
                type="button"
                disabled={telegramMutation.isPending}
                onClick={handleSendTelegram}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#047857]/40 dark:border-[#10B981]/40 text-[#047857] dark:text-[#10B981] hover:bg-[#10B981]/10 text-xs font-medium cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                {telegramMutation.isPending ? 'Sending…' : 'Send PDF to Telegram'}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Live Interactive Data Preview */}
      {previewData && (
        <section className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#DDE7E3] dark:border-[#1D2B35] pb-4">
            <div>
              <h3 className="text-base font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                {previewData.title} — {previewData.workspaceName}
              </h3>
              <p className="text-xs font-mono-tabular text-slate-500 mt-1">
                {previewData.windowStartIst} — {previewData.windowEndIst} · Scope: {previewData.monitorFilterName}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPreviewData(null)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Close preview
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#080D12]/70 p-4">
              <p className="text-[11px] text-slate-500">Uptime</p>
              <p className="text-xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-1">
                {previewData.summary.uptimePercent !== null
                  ? `${previewData.summary.uptimePercent.toFixed(2)}%`
                  : 'Unobserved'}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {previewData.summary.totalChecks} checks
              </p>
            </div>
            <div className="rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#080D12]/70 p-4">
              <p className="text-[11px] text-slate-500">Monitoring coverage</p>
              <p className="text-xl font-semibold font-mono-tabular text-cyan-700 dark:text-[#38BDF8] mt-1">
                {previewData.summary.coveragePercent.toFixed(1)}%
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {previewData.summary.totalMonitors} service(s)
              </p>
            </div>
            <div className="rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#080D12]/70 p-4">
              <p className="text-[11px] text-slate-500">Avg / p95 latency</p>
              <p className="text-xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-1">
                {previewData.summary.avgResponseMs !== null
                  ? `${Math.round(previewData.summary.avgResponseMs)} ms`
                  : 'N/A'}
              </p>
              <p className="text-[11px] font-mono-tabular text-slate-500 mt-1">
                p95:{' '}
                {previewData.summary.p95ResponseMs !== null
                  ? `${Math.round(previewData.summary.p95ResponseMs)} ms`
                  : 'N/A'}
              </p>
            </div>
            <div className="rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#080D12]/70 p-4">
              <p className="text-[11px] text-slate-500">Downtime</p>
              <p className="text-xl font-semibold font-mono-tabular text-[#10241D] dark:text-[#F8FAFC] mt-1">
                {formatDuration(previewData.summary.downtimeMinutes)}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {previewData.summary.activeIncidents} active · {previewData.summary.resolvedIncidents} resolved
              </p>
            </div>
          </div>

          {previewData.responseSeries.some((pt) => pt.avgResponseMs !== null) && (
            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-[#10241D] dark:text-[#CBD5E1]">
                Average response time (ms)
              </h4>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={previewData.responseSeries.slice(-24)}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.14)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: '#64748b', fontSize: 10 }} axisLine={false} tickLine={false} unit="ms" />
                    <Tooltip contentStyle={{ backgroundColor: '#0B1218', borderColor: '#1D2B35', borderRadius: 8, fontSize: 12, color: '#F1F5F9' }} />
                    <Bar dataKey="avgResponseMs" name="Avg ms" fill="#10B981" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {previewData.includeAi && previewData.aiRecommendations.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                AI-generated suggestions (not verified facts)
              </div>
              <p className="text-[11px] text-amber-800/90 dark:text-amber-200/80">
                {previewData.aiDisclaimer}
              </p>
              <div className="space-y-2 pt-1">
                {previewData.aiRecommendations.map((rec, idx) => (
                  <div key={`${rec.incidentTitle}-${idx}`} className="text-xs text-slate-800 dark:text-slate-200">
                    <span className="font-semibold">{rec.monitorName} — {rec.incidentTitle}:</span>{' '}
                    {rec.possibleRootCause}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Report History */}
      <section className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] overflow-x-auto">
        <div className="px-5 py-4 border-b border-[#DDE7E3] dark:border-[#1D2B35] flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
            {isLive ? 'Report Generation & Delivery History' : 'Sample Incident Summary (Preview Mode)'}
          </h3>
          {isLive && (
            <span className="text-[11px] text-slate-500">Latest 40 workspace records</span>
          )}
        </div>

        {isLive ? (
          historyQuery.isLoading ? (
            <div className="p-6 text-xs text-slate-500">Loading report history…</div>
          ) : history.length === 0 ? (
            <div className="p-6 text-xs text-slate-500">
              No reports generated yet. Use the controls above to preview or download your first PDF or CSV report.
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="border-b border-[#DDE7E3]/70 dark:border-[#1D2B35] text-slate-500">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Type</th>
                  <th className="py-2.5 px-4 font-medium">Source</th>
                  <th className="py-2.5 px-4 font-medium">Format</th>
                  <th className="py-2.5 px-4 font-medium">Service</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-5 font-medium text-right">Created (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
                {history.map((run) => (
                  <tr key={run.id}>
                    <td className="py-3 px-5 font-medium capitalize text-[#10241D] dark:text-[#F8FAFC]">
                      {run.report_type.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-4 capitalize text-[#52645D] dark:text-[#94A3B8]">
                      {run.trigger_source.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-4 uppercase font-mono-tabular text-slate-500">
                      {run.export_format || 'telegram'}
                    </td>
                    <td className="py-3 px-4 text-[#52645D] dark:text-[#94A3B8]">
                      {run.monitor_name || 'All services'}
                    </td>
                    <td className="py-3 px-4 capitalize">
                      <span
                        className={
                          run.status === 'sent'
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : run.status === 'failed'
                            ? 'text-red-600 dark:text-red-400 font-medium'
                            : 'text-amber-600 dark:text-amber-400 font-medium'
                        }
                      >
                        {run.status}
                      </span>
                      {run.delivery_error && (
                        <span className="block text-[11px] text-slate-500 max-w-xs truncate">
                          {run.delivery_error}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-5 text-right font-mono-tabular text-slate-500">
                      {formatIST(run.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <table className="w-full text-xs text-left">
            <thead className="border-b border-[#DDE7E3]/70 dark:border-[#1D2B35] text-slate-500">
              <tr>
                <th className="py-2.5 px-5 font-medium">Incident</th>
                <th className="py-2.5 px-4 font-medium">Monitor</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium text-right">Duration</th>
                <th className="py-2.5 px-5 font-medium text-right">Started (IST)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
              {DEMO_INCIDENTS.map((inc) => (
                <tr key={inc.id}>
                  <td className="py-3 px-5 font-medium text-[#10241D] dark:text-[#F8FAFC]">{inc.title}</td>
                  <td className="py-3 px-4 text-[#52645D] dark:text-[#94A3B8]">{inc.monitorName}</td>
                  <td className="py-3 px-4 capitalize text-[#52645D] dark:text-[#94A3B8]">{inc.status}</td>
                  <td className="py-3 px-4 text-right font-mono-tabular">{formatDuration(inc.durationMinutes)}</td>
                  <td className="py-3 px-5 text-right font-mono-tabular text-slate-500">{formatIST(inc.startedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Embedded Real PDF Preview Modal */}
      {pdfPreviewUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="PDF report preview"
        >
          <div className="w-full max-w-5xl h-[90vh] flex flex-col rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#DDE7E3] dark:border-[#1D2B35] flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] truncate">
                {pdfPreviewTitle}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download
                </button>
                <button
                  type="button"
                  onClick={() => {
                    URL.revokeObjectURL(pdfPreviewUrl);
                    setPdfPreviewUrl(null);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs text-[#10241D] dark:text-[#E2E8F0] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  Close
                </button>
              </div>
            </div>
            <iframe
              src={pdfPreviewUrl}
              title="PulseWatch PDF Report Preview"
              className="w-full flex-1 bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
