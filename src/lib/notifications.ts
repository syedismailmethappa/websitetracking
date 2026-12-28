import type {
  NotificationChannel,
  NotificationChannelType,
  NotificationConfigSource,
  NotificationDeliveryStatus,
  NotificationItem,
  NotificationType,
  ReportRun,
  ReportRunStatus,
  ReportSettings,
  ReportSettingsResponse,
  ReportType,
  WorkspaceRole,
} from '../types';
import { ApiError, apiRequest } from './api';

export interface ApiNotificationPayload {
  id: string;
  monitor?: string | null;
  monitorName?: string | null;
  notification_type: NotificationType;
  channel: NotificationChannelType;
  title: string;
  message: string;
  is_read: boolean;
  delivery_status?: NotificationDeliveryStatus;
  delivered: boolean;
  delivery_error?: string;
  attempts?: number;
  last_attempt_at?: string | null;
  delivered_at?: string | null;
  created_at: string;
}

export interface ApiChannelStatusPayload {
  id: string;
  channel_type: NotificationChannelType;
  name: string;
  enabled: boolean;
  configured: boolean;
  source?: NotificationConfigSource;
  reason?: string;
  cooldown_minutes?: number;
  last_tested_at?: string | null;
  has_workspace_recipient?: boolean;
  can_send_test?: boolean;
}

export interface ApiNotificationsStatusResponse {
  workspace_id: string;
  role: WorkspaceRole;
  can_manage_channels: boolean;
  channels: ApiChannelStatusPayload[];
}

export interface NotificationsStatusResult {
  workspaceId: string;
  role: WorkspaceRole;
  canManageChannels: boolean;
  channels: NotificationChannel[];
}

export type ApiRequestFn = typeof apiRequest;

const TOKEN_LEAK_PATTERN = /bot\d+:[A-Za-z0-9_-]{10,}/gi;
const BEARER_LEAK_PATTERN = /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;

export function sanitizeDisplayError(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(TOKEN_LEAK_PATTERN, 'bot[REDACTED]')
    .replace(BEARER_LEAK_PATTERN, '$1[REDACTED]')
    .trim();
}

export function normalizeDeliveryStatus(
  rawStatus: string | undefined,
  delivered: boolean
): NotificationDeliveryStatus {
  if (rawStatus === 'sent' && delivered) return 'sent';
  if (rawStatus === 'failed') return 'failed';
  if (rawStatus === 'pending') return 'pending';
  return delivered ? 'sent' : 'failed';
}

export function mapApiNotification(raw: ApiNotificationPayload): NotificationItem {
  const delivered = Boolean(raw.delivered);
  const deliveryStatus = normalizeDeliveryStatus(raw.delivery_status, delivered);
  return {
    id: raw.id,
    monitorId: raw.monitor ?? null,
    monitorName: raw.monitorName ?? null,
    type: raw.notification_type,
    title: raw.title,
    message: sanitizeDisplayError(raw.message || ''),
    channel: raw.channel,
    read: Boolean(raw.is_read),
    deliveryStatus,
    delivered: deliveryStatus === 'sent' && delivered,
    deliveryError: sanitizeDisplayError(raw.delivery_error || ''),
    attempts: typeof raw.attempts === 'number' ? raw.attempts : 0,
    lastAttemptAt: raw.last_attempt_at ?? null,
    deliveredAt: raw.delivered_at ?? null,
    createdAt: raw.created_at,
  };
}

export function mapApiChannelStatus(raw: ApiChannelStatusPayload): NotificationChannel {
  return {
    id: raw.id,
    channelType: raw.channel_type,
    name: raw.name,
    configured: Boolean(raw.configured),
    enabled: Boolean(raw.enabled),
    source: raw.source ?? (raw.configured ? 'server_default' : 'none'),
    reason: sanitizeDisplayError(raw.reason || ''),
    cooldownMinutes: raw.cooldown_minutes ?? 10,
    lastTestedAt: raw.last_tested_at ?? null,
    hasWorkspaceRecipient: Boolean(raw.has_workspace_recipient),
    canSendTest: Boolean(raw.can_send_test),
  };
}

export function getChannelConfigLabel(channel: NotificationChannel): string {
  if (!channel.enabled) return 'Disabled for workspace';
  if (!channel.configured) return 'Not configured';
  if (channel.source === 'builtin') return 'Active';
  if (channel.source === 'workspace') return 'Configured (workspace recipient)';
  return 'Configured (server default)';
}

export function getNotificationTypeLabel(type: NotificationType): string {
  switch (type) {
    case 'downtime':
      return 'Downtime';
    case 'recovery':
      return 'Recovery';
    case 'slow_response':
      return 'Slow Response';
    case 'ssl_expiry':
      return 'SSL Expiry';
    case 'domain_expiry':
      return 'Domain Expiry';
    case 'summary':
      return 'Summary / Test';
    default:
      return type;
  }
}

export function getChannelLabel(channel: NotificationChannelType): string {
  switch (channel) {
    case 'telegram':
      return 'Telegram';
    case 'email':
      return 'Email (Gmail)';
    case 'in_app':
      return 'In-App';
    default:
      return channel;
  }
}

export function canConfirmDeliverySuccess(item: NotificationItem): boolean {
  return item.deliveryStatus === 'sent' && item.delivered === true;
}

export async function fetchNotificationStatus(
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<NotificationsStatusResult> {
  const data = await requestFn<ApiNotificationsStatusResponse>('/api/v1/notifications/status/', {
    workspaceId,
  });
  return {
    workspaceId: data.workspace_id,
    role: data.role,
    canManageChannels: Boolean(data.can_manage_channels),
    channels: (data.channels ?? []).map(mapApiChannelStatus),
  };
}

export async function fetchNotifications(
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<NotificationItem[]> {
  const payload = await requestFn<ApiNotificationPayload[] | { results: ApiNotificationPayload[] }>(
    '/api/v1/notifications/',
    { workspaceId }
  );
  const rows = Array.isArray(payload) ? payload : payload.results ?? [];
  return rows.map(mapApiNotification);
}

export async function sendTestNotification(
  channelType: NotificationChannelType,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<NotificationItem> {
  const payload = await requestFn<ApiNotificationPayload>('/api/v1/notifications/test/', {
    method: 'POST',
    workspaceId,
    body: JSON.stringify({ channel: channelType }),
  });
  const mapped = mapApiNotification(payload);
  if (!canConfirmDeliverySuccess(mapped)) {
    throw new ApiError(
      502,
      mapped.deliveryError || 'Delivery was not confirmed by the notification provider.'
    );
  }
  return mapped;
}

export async function retryNotificationDelivery(
  notificationId: string,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<NotificationItem> {
  const payload = await requestFn<ApiNotificationPayload>(
    `/api/v1/notifications/${notificationId}/retry/`,
    {
      method: 'POST',
      workspaceId,
    }
  );
  const mapped = mapApiNotification(payload);
  if (!canConfirmDeliverySuccess(mapped)) {
    throw new ApiError(
      502,
      mapped.deliveryError || 'Retry did not confirm delivery.'
    );
  }
  return mapped;
}

export async function markAllNotificationsRead(
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<{ updated: number }> {
  return requestFn<{ updated: number }>('/api/v1/notifications/mark-all-read/', {
    method: 'POST',
    workspaceId,
  });
}

export async function markNotificationRead(
  notificationId: string,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<NotificationItem> {
  const payload = await requestFn<ApiNotificationPayload>(
    `/api/v1/notifications/${notificationId}/mark-read/`,
    {
      method: 'POST',
      workspaceId,
    }
  );
  return mapApiNotification(payload);
}

export interface ApiReportSettingsPayload {
  daily_report_enabled: boolean;
  weekly_report_enabled: boolean;
  report_time: string;
  timezone: string;
  weekly_day: number;
  ai_incident_analysis_enabled: boolean;
  updated_at?: string | null;
}

export interface ApiReportRunPayload {
  id: string;
  report_type: ReportType;
  trigger_source: 'scheduled' | 'test';
  period_key: string;
  window_start: string;
  window_end: string;
  status: ReportRunStatus;
  stats_json?: Record<string, unknown>;
  delivery_error?: string;
  attempts?: number;
  created_at: string;
  delivered_at?: string | null;
}

export interface ApiReportSettingsResponse {
  settings: ApiReportSettingsPayload;
  gemini_configured: boolean;
  telegram_configured: boolean;
  can_manage: boolean;
  recent_reports: ApiReportRunPayload[];
}

export function mapApiReportSettings(raw: ApiReportSettingsPayload): ReportSettings {
  return {
    dailyReportEnabled: Boolean(raw.daily_report_enabled),
    weeklyReportEnabled: Boolean(raw.weekly_report_enabled),
    reportTime: raw.report_time || '08:00',
    timezone: raw.timezone || 'Asia/Kolkata',
    weeklyDay: typeof raw.weekly_day === 'number' ? raw.weekly_day : 0,
    aiIncidentAnalysisEnabled: Boolean(raw.ai_incident_analysis_enabled),
    updatedAt: raw.updated_at ?? null,
  };
}

export function mapApiReportRun(raw: ApiReportRunPayload): ReportRun {
  return {
    id: raw.id,
    reportType: raw.report_type,
    triggerSource: raw.trigger_source,
    periodKey: raw.period_key,
    windowStart: raw.window_start,
    windowEnd: raw.window_end,
    status: raw.status,
    stats: raw.stats_json ?? {},
    deliveryError: sanitizeDisplayError(raw.delivery_error || ''),
    attempts: typeof raw.attempts === 'number' ? raw.attempts : 0,
    createdAt: raw.created_at,
    deliveredAt: raw.delivered_at ?? null,
  };
}

export async function fetchReportSettings(
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<ReportSettingsResponse> {
  const data = await requestFn<ApiReportSettingsResponse>('/api/v1/notifications/report-settings/', {
    workspaceId,
  });
  return {
    settings: mapApiReportSettings(data.settings),
    geminiConfigured: Boolean(data.gemini_configured),
    telegramConfigured: Boolean(data.telegram_configured),
    canManage: Boolean(data.can_manage),
    recentReports: (data.recent_reports ?? []).map(mapApiReportRun),
  };
}

export async function updateReportSettings(
  patch: Partial<ReportSettings>,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<ReportSettingsResponse> {
  const body: Partial<ApiReportSettingsPayload> = {};
  if (patch.dailyReportEnabled !== undefined) body.daily_report_enabled = patch.dailyReportEnabled;
  if (patch.weeklyReportEnabled !== undefined) body.weekly_report_enabled = patch.weeklyReportEnabled;
  if (patch.reportTime !== undefined) body.report_time = patch.reportTime;
  if (patch.timezone !== undefined) body.timezone = patch.timezone;
  if (patch.weeklyDay !== undefined) body.weekly_day = patch.weeklyDay;
  if (patch.aiIncidentAnalysisEnabled !== undefined) {
    body.ai_incident_analysis_enabled = patch.aiIncidentAnalysisEnabled;
  }
  const data = await requestFn<ApiReportSettingsResponse>('/api/v1/notifications/report-settings/', {
    method: 'PATCH',
    workspaceId,
    body: JSON.stringify(body),
  });
  return {
    settings: mapApiReportSettings(data.settings),
    geminiConfigured: Boolean(data.gemini_configured),
    telegramConfigured: Boolean(data.telegram_configured),
    canManage: Boolean(data.can_manage),
    recentReports: (data.recent_reports ?? []).map(mapApiReportRun),
  };
}

export async function sendTestReport(
  reportType: ReportType,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<ReportRun> {
  const payload = await requestFn<ApiReportRunPayload>('/api/v1/notifications/reports/test/', {
    method: 'POST',
    workspaceId,
    body: JSON.stringify({ report_type: reportType }),
  });
  const mapped = mapApiReportRun(payload);
  if (mapped.status !== 'sent' || !mapped.deliveredAt) {
    throw new ApiError(
      mapped.status === 'skipped' ? 503 : 502,
      mapped.deliveryError || 'Report delivery was not confirmed by Telegram.'
    );
  }
  return mapped;
}
