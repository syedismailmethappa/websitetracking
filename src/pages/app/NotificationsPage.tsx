import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { DEMO_CHANNELS, DEMO_NOTIFICATIONS } from '../../lib/demoData';
import { ApiError } from '../../lib/api';
import {
  fetchNotifications,
  fetchNotificationStatus,
  fetchReportSettings,
  getChannelConfigLabel,
  getChannelLabel,
  getNotificationTypeLabel,
  markAllNotificationsRead,
  retryNotificationDelivery,
  sanitizeDisplayError,
  sendTestNotification,
  sendTestReport,
  updateReportSettings,
} from '../../lib/notifications';
import { formatISTShort } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';
import type {
  NotificationChannel,
  NotificationChannelType,
  NotificationItem,
  ReportRun,
  ReportSettings,
  ReportType,
} from '../../types';

const DEFAULT_REPORT_SETTINGS: ReportSettings = {
  dailyReportEnabled: true,
  weeklyReportEnabled: true,
  reportTime: '08:00',
  timezone: 'Asia/Kolkata',
  weeklyDay: 0,
  aiIncidentAnalysisEnabled: true,
  updatedAt: null,
};

const WEEKDAY_OPTIONS = [
  { value: 0, label: 'Monday' },
  { value: 1, label: 'Tuesday' },
  { value: 2, label: 'Wednesday' },
  { value: 3, label: 'Thursday' },
  { value: 4, label: 'Friday' },
  { value: 5, label: 'Saturday' },
  { value: 6, label: 'Sunday' },
];

const TIMEZONE_OPTIONS = [
  'Asia/Kolkata',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Singapore',
  'Asia/Tokyo',
];

function ReportRunBadge({ status }: { status: ReportRun['status'] }) {
  if (status === 'sent') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-[#22C55E]">
        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
        Sent
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-[#F59E0B]">
        <Clock className="w-3 h-3" aria-hidden="true" />
        Pending
      </span>
    );
  }
  if (status === 'skipped') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
        Skipped
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 dark:text-[#EF4444]">
      <AlertCircle className="w-3 h-3" aria-hidden="true" />
      Failed
    </span>
  );
}

function DeliveryStatusBadge({ status }: { status: NotificationItem['deliveryStatus'] }) {
  if (status === 'sent') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-[#22C55E]">
        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
        Sent
      </span>
    );
  }
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-[#F59E0B]">
        <Clock className="w-3 h-3" aria-hidden="true" />
        Pending
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 dark:text-[#EF4444]">
      <AlertCircle className="w-3 h-3" aria-hidden="true" />
      Failed
    </span>
  );
}

export function NotificationsPage() {
  const { mode, activeWorkspace, isAuthenticated, checkingHealth } = useAuth();
  const queryClient = useQueryClient();
  const isLive = mode === 'live';

  const [previewItems, setPreviewItems] = useState<NotificationItem[]>(DEMO_NOTIFICATIONS);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [testingChannel, setTestingChannel] = useState<NotificationChannelType | null>(null);
  const [testingReport, setTestingReport] = useState<ReportType | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [channelFilter, setChannelFilter] = useState<'all' | NotificationChannelType>('all');
  const [deliveryFilter, setDeliveryFilter] = useState<'all' | NotificationItem['deliveryStatus']>('all');
  const [reportDraft, setReportDraft] = useState<ReportSettings>(DEFAULT_REPORT_SETTINGS);

  const statusQueryKey = ['notification-status', activeWorkspace?.id ?? 'default'] as const;
  const listQueryKey = ['notifications', activeWorkspace?.id ?? 'default'] as const;
  const reportSettingsQueryKey = ['report-settings', activeWorkspace?.id ?? 'default'] as const;

  const statusQuery = useQuery({
    queryKey: statusQueryKey,
    enabled: isLive && isAuthenticated && !checkingHealth,
    retry: (failureCount, err) =>
      !(err instanceof ApiError && (err.status === 401 || err.status === 403)) && failureCount < 1,
    queryFn: () => fetchNotificationStatus(activeWorkspace?.id),
  });

  const notificationsQuery = useQuery({
    queryKey: listQueryKey,
    enabled: isLive && isAuthenticated && !checkingHealth,
    retry: (failureCount, err) =>
      !(err instanceof ApiError && (err.status === 401 || err.status === 403)) && failureCount < 1,
    queryFn: () => fetchNotifications(activeWorkspace?.id),
  });

  const reportSettingsQuery = useQuery({
    queryKey: reportSettingsQueryKey,
    enabled: isLive && isAuthenticated && !checkingHealth,
    retry: (failureCount, err) =>
      !(err instanceof ApiError && (err.status === 401 || err.status === 403)) && failureCount < 1,
    queryFn: () => fetchReportSettings(activeWorkspace?.id),
  });

  useEffect(() => {
    if (reportSettingsQuery.data?.settings) {
      setReportDraft(reportSettingsQuery.data.settings);
    }
  }, [reportSettingsQuery.data?.settings]);

  const channels: NotificationChannel[] = useMemo(() => {
    if (isLive) {
      return statusQuery.data?.channels ?? [];
    }
    return DEMO_CHANNELS;
  }, [isLive, statusQuery.data]);

  const canManageChannels = isLive ? Boolean(statusQuery.data?.canManageChannels) : false;

  const allItems = useMemo(() => {
    if (isLive) {
      return notificationsQuery.data ?? [];
    }
    return previewItems;
  }, [isLive, notificationsQuery.data, previewItems]);

  const visibleItems = useMemo(() => {
    return allItems.filter((item) => {
      if (channelFilter !== 'all' && item.channel !== channelFilter) return false;
      if (deliveryFilter !== 'all' && item.deliveryStatus !== deliveryFilter) return false;
      return true;
    });
  }, [allItems, channelFilter, deliveryFilter]);

  const testMutation = useMutation({
    mutationFn: async (channel: NotificationChannel) => {
      setTestingChannel(channel.channelType);
      const result = await sendTestNotification(channel.channelType, activeWorkspace?.id);
      return { channel, result };
    },
    onSuccess: async ({ channel, result }) => {
      setFeedback({
        kind: 'success',
        message: `Test notification confirmed delivered via ${channel.name} at ${formatISTShort(
          result.deliveredAt ?? result.createdAt
        )}.`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: listQueryKey }),
        queryClient.invalidateQueries({ queryKey: statusQueryKey }),
      ]);
    },
    onError: async (err, channel) => {
      const detail =
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
          ? err.message
          : 'Notification delivery failed.';
      setFeedback({
        kind: 'error',
        message: `Test notification failed for ${channel.name}: ${sanitizeDisplayError(detail)}`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: listQueryKey }),
        queryClient.invalidateQueries({ queryKey: statusQueryKey }),
      ]);
    },
    onSettled: () => {
      setTestingChannel(null);
    },
  });

  const retryMutation = useMutation({
    mutationFn: async (item: NotificationItem) => {
      setRetryingId(item.id);
      return retryNotificationDelivery(item.id, activeWorkspace?.id);
    },
    onSuccess: async (updated) => {
      setFeedback({
        kind: 'success',
        message: `Retry confirmed delivered via ${getChannelLabel(updated.channel)} (${updated.attempts} attempts).`,
      });
      await queryClient.invalidateQueries({ queryKey: listQueryKey });
    },
    onError: async (err) => {
      const detail =
        err instanceof ApiError ? err.detail : err instanceof Error ? err.message : 'Retry failed.';
      setFeedback({
        kind: 'error',
        message: `Retry failed: ${sanitizeDisplayError(detail)}`,
      });
      await queryClient.invalidateQueries({ queryKey: listQueryKey });
    },
    onSettled: () => {
      setRetryingId(null);
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => markAllNotificationsRead(activeWorkspace?.id),
    onSuccess: async ({ updated }) => {
      setFeedback({
        kind: 'info',
        message:
          updated > 0 ? `Marked ${updated} notifications as read.` : 'All notifications are already read.',
      });
      await queryClient.invalidateQueries({ queryKey: listQueryKey });
    },
    onError: (err) => {
      const detail = err instanceof ApiError ? err.detail : 'Unable to mark notifications read.';
      setFeedback({ kind: 'error', message: sanitizeDisplayError(detail) });
    },
  });

  const handleMarkAllRead = () => {
    setFeedback(null);
    if (!isLive) {
      setPreviewItems((prev) => prev.map((n) => ({ ...n, read: true })));
      setFeedback({ kind: 'info', message: 'Preview Mode: updated sample view locally only.' });
      return;
    }
    markAllMutation.mutate();
  };

  const triggerTest = (channel: NotificationChannel) => {
    setFeedback(null);
    if (!isLive) {
      setFeedback({
        kind: 'info',
        message: `Preview Mode is read-only. Connect the Django backend to send real test notifications for "${channel.name}".`,
      });
      return;
    }
    if (!canManageChannels) {
      setFeedback({
        kind: 'error',
        message: 'Only workspace Owners and Admins can send test notifications.',
      });
      return;
    }
    if (!channel.configured) {
      setFeedback({
        kind: 'error',
        message: channel.reason || `${channel.name} is not configured on the Django server.`,
      });
      return;
    }
    if (!channel.enabled) {
      setFeedback({
        kind: 'error',
        message: `${channel.name} is currently disabled for this workspace.`,
      });
      return;
    }
    testMutation.mutate(channel);
  };

  const handleRetry = (item: NotificationItem) => {
    setFeedback(null);
    if (!isLive) {
      setFeedback({
        kind: 'info',
        message: 'Preview Mode is read-only. Connect the Django backend to retry failed deliveries.',
      });
      return;
    }
    if (!canManageChannels) {
      setFeedback({
        kind: 'error',
        message: 'Only workspace Owners and Admins can retry failed notifications.',
      });
      return;
    }
    retryMutation.mutate(item);
  };

  const saveReportSettingsMutation = useMutation({
    mutationFn: (next: Partial<ReportSettings>) => updateReportSettings(next, activeWorkspace?.id),
    onSuccess: (data) => {
      queryClient.setQueryData(reportSettingsQueryKey, data);
      setReportDraft(data.settings);
      setFeedback({ kind: 'success', message: 'Scheduled report and AI analysis settings saved.' });
    },
    onError: (err) => {
      const detail =
        err instanceof ApiError ? err.detail : err instanceof Error ? err.message : 'Unable to save settings.';
      setFeedback({ kind: 'error', message: `Failed to save report settings: ${sanitizeDisplayError(detail)}` });
    },
  });

  const testReportMutation = useMutation({
    mutationFn: async (reportType: ReportType) => {
      setTestingReport(reportType);
      const run = await sendTestReport(reportType, activeWorkspace?.id);
      return { reportType, run };
    },
    onSuccess: async ({ reportType, run }) => {
      setFeedback({
        kind: 'success',
        message: `Test ${reportType} report confirmed delivered to Telegram at ${formatISTShort(
          run.deliveredAt ?? run.createdAt
        )}.`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: reportSettingsQueryKey }),
        queryClient.invalidateQueries({ queryKey: listQueryKey }),
      ]);
    },
    onError: async (err, reportType) => {
      const detail =
        err instanceof ApiError ? err.detail : err instanceof Error ? err.message : 'Report delivery failed.';
      setFeedback({
        kind: 'error',
        message: `Test ${reportType} report failed: ${sanitizeDisplayError(detail)}`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: reportSettingsQueryKey }),
        queryClient.invalidateQueries({ queryKey: listQueryKey }),
      ]);
    },
    onSettled: () => {
      setTestingReport(null);
    },
  });

  const canManageReports = isLive ? Boolean(reportSettingsQuery.data?.canManage) : false;
  const geminiConfigured = isLive ? Boolean(reportSettingsQuery.data?.geminiConfigured) : false;
  const telegramConfiguredForReports = isLive ? Boolean(reportSettingsQuery.data?.telegramConfigured) : false;
  const recentReports = isLive ? reportSettingsQuery.data?.recentReports ?? [] : [];

  const handleSaveReportSettings = () => {
    setFeedback(null);
    if (!isLive) {
      setFeedback({
        kind: 'info',
        message: 'Preview Mode is read-only. Connect the Django backend to persist report settings.',
      });
      return;
    }
    if (!canManageReports) {
      setFeedback({ kind: 'error', message: 'Only workspace Owners and Admins can update report settings.' });
      return;
    }
    saveReportSettingsMutation.mutate(reportDraft);
  };

  const handleSendTestReport = (reportType: ReportType) => {
    setFeedback(null);
    if (!isLive) {
      setFeedback({
        kind: 'info',
        message: `Preview Mode is read-only. Connect the Django backend to send a real ${reportType} test report.`,
      });
      return;
    }
    if (!canManageReports) {
      setFeedback({ kind: 'error', message: 'Only workspace Owners and Admins can send test reports.' });
      return;
    }
    if (!telegramConfiguredForReports) {
      setFeedback({
        kind: 'error',
        message: 'Telegram is not configured for this workspace yet.',
      });
      return;
    }
    testReportMutation.mutate(reportType);
  };

  const refreshAll = () => {
    if (!isLive) return;
    void Promise.all([
      statusQuery.refetch(),
      notificationsQuery.refetch(),
      reportSettingsQuery.refetch(),
    ]);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">Notifications</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Downtime, recovery, slow response, SSL expiry, and domain expiry alerts with cooldown deduplication.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isLive && (
            <button
              type="button"
              onClick={refreshAll}
              disabled={statusQuery.isFetching || notificationsQuery.isFetching}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  statusQuery.isFetching || notificationsQuery.isFetching ? 'animate-spin' : ''
                }`}
                aria-hidden="true"
              />
              Refresh
            </button>
          )}
          <button
            type="button"
            onClick={handleMarkAllRead}
            disabled={isLive && markAllMutation.isPending}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            Mark all read
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border p-3.5 flex items-start justify-between gap-3 text-xs ${
            feedback.kind === 'success'
              ? 'border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
              : feedback.kind === 'error'
              ? 'border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-800 dark:text-red-200'
              : 'border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            {feedback.kind === 'success' ? (
              <CheckCircle2
                className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-[#22C55E]"
                aria-hidden="true"
              />
            ) : (
              <AlertCircle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  feedback.kind === 'error'
                    ? 'text-red-600 dark:text-[#EF4444]'
                    : 'text-amber-600 dark:text-[#F59E0B]'
                }`}
                aria-hidden="true"
              />
            )}
            <span className="break-words">{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss message"
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {isLive && (statusQuery.isError || notificationsQuery.isError) && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-50 dark:bg-red-500/10 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-red-800 dark:text-red-200"
        >
          <div className="flex items-start gap-2">
            <AlertCircle
              className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-[#EF4444]"
              aria-hidden="true"
            />
            <span>
              Failed to load notifications from Django API:{' '}
              {sanitizeDisplayError(
                statusQuery.error instanceof Error
                  ? statusQuery.error.message
                  : notificationsQuery.error instanceof Error
                  ? notificationsQuery.error.message
                  : 'Unknown error'
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={refreshAll}
            className="px-3 py-1.5 rounded-md border border-red-400/50 text-xs font-medium hover:bg-red-100 dark:hover:bg-red-500/20 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Channel Configuration Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {isLive && statusQuery.isLoading ? (
          Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4 space-y-3"
            >
              <div className="h-4 w-40 rounded bg-[#DDE7E3]/70 dark:bg-[#17232D] animate-pulse" />
              <div className="h-3 w-full rounded bg-[#DDE7E3]/70 dark:bg-[#17232D] animate-pulse" />
              <div className="h-8 w-full rounded bg-[#DDE7E3]/70 dark:bg-[#17232D] animate-pulse" />
            </div>
          ))
        ) : (
          channels.map((ch) => {
            const isTesting = testingChannel === ch.channelType;
            const disabled = !isLive || !ch.canSendTest || isTesting;
            const buttonTitle = !isLive
              ? 'Preview Mode is read-only'
              : !canManageChannels
              ? 'Owner or Admin role required to send test notifications'
              : !ch.configured
              ? ch.reason || 'Channel is not configured on the server'
              : !ch.enabled
              ? 'Channel is disabled for this workspace'
              : `Send a real test notification via ${ch.name}`;

            return (
              <div
                key={ch.id}
                className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4 flex flex-col gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">{ch.name}</p>
                    <span
                      className={`text-[11px] font-medium shrink-0 ${
                        ch.configured && ch.enabled
                          ? 'text-emerald-600 dark:text-[#22C55E]'
                          : 'text-slate-500'
                      }`}
                    >
                      {getChannelConfigLabel(ch)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Cooldown {ch.cooldownMinutes}m
                    {ch.lastTestedAt ? ` · Last tested ${formatISTShort(ch.lastTestedAt)}` : ''}
                  </p>
                  {ch.reason && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">{ch.reason}</p>
                  )}
                </div>

                <button
                  type="button"
                  disabled={disabled}
                  title={buttonTitle}
                  onClick={() => triggerTest(ch)}
                  className="mt-auto inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                >
                  {isTesting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      Sending...
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      Send Test
                    </>
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Scheduled Telegram Reports & AI Incident Analysis */}
      <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#047857] dark:text-[#10B981]" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                Scheduled Reports & AI Incident Analysis
              </h3>
            </div>
            <p className="text-xs text-slate-500">
              Automated daily (8:00 AM IST default) and weekly Telegram summaries powered by the 5-minute Cloudflare scheduler.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
            <span className={telegramConfiguredForReports ? 'text-emerald-600 dark:text-[#22C55E]' : ''}>
              Telegram: {isLive ? (telegramConfiguredForReports ? 'Ready' : 'Not configured') : 'Preview'}
            </span>
            <span className="inline-flex items-center gap-1">
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              <span className={geminiConfigured ? 'text-emerald-600 dark:text-[#22C55E]' : ''}>
                Gemini AI: {isLive ? (geminiConfigured ? 'Ready' : 'Not configured') : 'Preview'}
              </span>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <label className="flex items-center justify-between gap-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] px-3 py-2.5 cursor-pointer">
            <span className="text-[#10241D] dark:text-[#E2E8F0] font-medium">Daily Telegram report</span>
            <input
              type="checkbox"
              checked={reportDraft.dailyReportEnabled}
              disabled={!isLive || !canManageReports}
              onChange={(e) => setReportDraft((prev) => ({ ...prev, dailyReportEnabled: e.target.checked }))}
              className="accent-[#10B981] w-4 h-4 disabled:opacity-50"
            />
          </label>

          <label className="flex items-center justify-between gap-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] px-3 py-2.5 cursor-pointer">
            <span className="text-[#10241D] dark:text-[#E2E8F0] font-medium">Weekly Telegram report</span>
            <input
              type="checkbox"
              checked={reportDraft.weeklyReportEnabled}
              disabled={!isLive || !canManageReports}
              onChange={(e) => setReportDraft((prev) => ({ ...prev, weeklyReportEnabled: e.target.checked }))}
              className="accent-[#10B981] w-4 h-4 disabled:opacity-50"
            />
          </label>

          <label className="flex items-center justify-between gap-2 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] px-3 py-2.5 cursor-pointer">
            <span className="text-[#10241D] dark:text-[#E2E8F0] font-medium">AI incident analysis</span>
            <input
              type="checkbox"
              checked={reportDraft.aiIncidentAnalysisEnabled}
              disabled={!isLive || !canManageReports}
              onChange={(e) =>
                setReportDraft((prev) => ({ ...prev, aiIncidentAnalysisEnabled: e.target.checked }))
              }
              className="accent-[#10B981] w-4 h-4 disabled:opacity-50"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <label htmlFor="report-time" className="block text-[11px] font-medium text-slate-500">
              Preferred time (24h)
            </label>
            <input
              id="report-time"
              type="time"
              value={reportDraft.reportTime}
              disabled={!isLive || !canManageReports}
              onChange={(e) => setReportDraft((prev) => ({ ...prev, reportTime: e.target.value }))}
              className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-transparent px-3 py-2 text-xs text-[#10241D] dark:text-[#F8FAFC] disabled:opacity-50"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="report-timezone" className="block text-[11px] font-medium text-slate-500">
              Timezone
            </label>
            <select
              id="report-timezone"
              value={reportDraft.timezone}
              disabled={!isLive || !canManageReports}
              onChange={(e) => setReportDraft((prev) => ({ ...prev, timezone: e.target.value }))}
              className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs text-[#10241D] dark:text-[#F8FAFC] disabled:opacity-50"
            >
              {TIMEZONE_OPTIONS.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="report-weekly-day" className="block text-[11px] font-medium text-slate-500">
              Weekly report day
            </label>
            <select
              id="report-weekly-day"
              value={reportDraft.weeklyDay}
              disabled={!isLive || !canManageReports}
              onChange={(e) => setReportDraft((prev) => ({ ...prev, weeklyDay: Number(e.target.value) }))}
              className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs text-[#10241D] dark:text-[#F8FAFC] disabled:opacity-50"
            >
              {WEEKDAY_OPTIONS.map((day) => (
                <option key={day.value} value={day.value}>
                  {day.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <p className="text-[11px] text-slate-500">
            {isLive
              ? canManageReports
                ? 'AI analysis sends only redacted monitor telemetry—never credentials or headers.'
                : 'Read-only: Owner or Admin role required to edit settings or send test reports.'
              : 'Preview Mode is read-only. Connect Django to configure scheduled reports.'}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!isLive || !canManageReports || !telegramConfiguredForReports || testingReport !== null}
              onClick={() => handleSendTestReport('daily')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {testingReport === 'daily' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Test Daily
            </button>
            <button
              type="button"
              disabled={!isLive || !canManageReports || !telegramConfiguredForReports || testingReport !== null}
              onClick={() => handleSendTestReport('weekly')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {testingReport === 'weekly' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Test Weekly
            </button>
            <button
              type="button"
              disabled={!isLive || !canManageReports || saveReportSettingsMutation.isPending}
              onClick={handleSaveReportSettings}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {saveReportSettingsMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Settings
            </button>
          </div>
        </div>

        {isLive && recentReports.length > 0 && (
          <div className="border-t border-[#DDE7E3]/70 dark:border-[#1D2B35] pt-3 space-y-2">
            <p className="text-[11px] font-medium text-slate-500">Recent report runs</p>
            <div className="divide-y divide-[#DDE7E3]/60 dark:divide-[#1D2B35]/70">
              {recentReports.slice(0, 5).map((run) => (
                <div key={run.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-medium text-slate-800 dark:text-slate-100 capitalize">
                      {run.reportType}
                    </span>
                    <span className="text-[11px] text-slate-500 capitalize">{run.triggerSource}</span>
                    <ReportRunBadge status={run.status} />
                    <span className="text-[11px] text-slate-400 font-mono-tabular">{run.periodKey}</span>
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono-tabular">
                    {formatISTShort(run.deliveredAt ?? run.createdAt)}
                  </div>
                  {run.deliveryError && (
                    <p className="w-full text-[11px] text-red-600 dark:text-red-400 break-words">
                      {run.deliveryError}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Delivery Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-[#DDE7E3]/70 dark:bg-[#17232D]">
          {(['all', 'telegram', 'in_app', 'email'] as const).map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setChannelFilter(ch)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                channelFilter === ch
                  ? 'bg-white dark:bg-[#111A22] text-[#10241D] dark:text-[#F8FAFC] shadow-xs'
                  : 'text-[#52645D] dark:text-[#94A3B8]'
              }`}
            >
              {ch === 'all' ? 'All Channels' : getChannelLabel(ch)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#DDE7E3]/70 dark:bg-[#17232D]">
          {(['all', 'sent', 'pending', 'failed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setDeliveryFilter(st)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium capitalize cursor-pointer transition-colors ${
                deliveryFilter === st
                  ? 'bg-white dark:bg-[#111A22] text-[#10241D] dark:text-[#F8FAFC] shadow-xs'
                  : 'text-[#52645D] dark:text-[#94A3B8]'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Notification History */}
      <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] divide-y divide-[#DDE7E3]/70 dark:divide-[#1D2B35]">
        {isLive && notificationsQuery.isLoading ? (
          Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="p-4 space-y-2">
              <div className="h-4 w-56 rounded bg-[#DDE7E3]/70 dark:bg-[#17232D] animate-pulse" />
              <div className="h-3 w-full max-w-lg rounded bg-[#DDE7E3]/70 dark:bg-[#17232D] animate-pulse" />
            </div>
          ))
        ) : visibleItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {allItems.length === 0 && isLive
              ? 'No notifications recorded in this workspace yet.'
              : 'No notifications match the selected filters.'}
          </div>
        ) : (
          visibleItems.map((n) => {
            const isRetrying = retryingId === n.id;
            const showRetry = n.deliveryStatus === 'failed' && n.channel !== 'in_app';
            return (
              <div key={n.id} className="p-4 flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <Bell
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      n.read ? 'text-slate-400' : 'text-[#047857] dark:text-[#10B981]'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <p
                        className={`text-xs font-medium ${
                          n.read ? 'text-[#52645D] dark:text-[#94A3B8]' : 'text-[#10241D] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {n.title}
                      </p>
                      <span className="text-[11px] text-slate-400">
                        {getNotificationTypeLabel(n.type)}
                      </span>
                      <DeliveryStatusBadge status={n.deliveryStatus} />
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 break-words">{n.message}</p>
                    {n.deliveryError && (
                      <p className="text-[11px] text-red-600 dark:text-red-400 mt-1 break-words">
                        Delivery error: {n.deliveryError}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400 mt-1 font-mono-tabular">
                      {getChannelLabel(n.channel)}
                      {n.monitorName ? ` · ${n.monitorName}` : ''}
                      {n.attempts > 0 ? ` · ${n.attempts} attempt${n.attempts === 1 ? '' : 's'}` : ''}
                      {` · ${formatISTShort(n.createdAt)}`}
                    </p>
                  </div>
                </div>

                {showRetry && (
                  <button
                    type="button"
                    disabled={!isLive || !canManageChannels || isRetrying}
                    title={
                      !isLive
                        ? 'Preview Mode is read-only'
                        : !canManageChannels
                        ? 'Owner or Admin role required to retry deliveries'
                        : `Retry delivery via ${getChannelLabel(n.channel)}`
                    }
                    onClick={() => handleRetry(n)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-medium text-[#10241D] dark:text-[#E2E8F0] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                  >
                    {isRetrying ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        Retrying
                      </>
                    ) : (
                      <>
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        Retry
                      </>
                    )}
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
