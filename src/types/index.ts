export type MonitorStatus =
  | 'online'
  | 'offline'
  | 'degraded'
  | 'paused'
  | 'pending'
  | 'unknown';

export type MonitorType = 'website' | 'api';
export type HttpMethod = 'GET' | 'HEAD';
export type IncidentStatus = 'investigating' | 'identified' | 'monitoring' | 'resolved';
export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'viewer';
export type PlanTier = 'free' | 'pro';
export type CheckIntervalMinutes = 5 | 10 | 15 | 30 | 60;

export interface User {
  id: string;
  email: string;
  fullName: string;
  emailVerified: boolean;
  createdAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  plan: PlanTier;
  role: WorkspaceRole;
  monitorLimit: number;
  statusPageLimit: number;
  retentionDays: number;
}

export interface JsonAssertion {
  field: string;
  expectedValue?: string;
  required: boolean;
}

export interface Monitor {
  id: string;
  name: string;
  url: string;
  type: MonitorType;
  method: HttpMethod;
  expectedStatusCodes: number[];
  timeoutSeconds: number;
  intervalMinutes: CheckIntervalMinutes;
  retryThreshold: number;
  recoveryThreshold: number;
  responseThresholdMs: number;
  tags: string[];
  status: MonitorStatus;
  uptime24h: number | null;
  uptime7d: number | null;
  uptime30d: number | null;
  coveragePercent: number;
  avgResponseMs: number | null;
  lastStatusCode: number | null;
  dnsResolutionMs: number | null;
  tlsHandshakeMs: number | null;
  lastErrorClass: string | null;
  lastCheckedAt: string | null;
  notifyOnDown: boolean;
  notifyOnRecovery: boolean;
  notifyOnSlow: boolean;
  hasCredential: boolean;
  credentialOriginMismatch?: boolean;
  isActive?: boolean;
  baselineStartedAt?: string | null;
  historicalChecksCount?: number;
  customHeaders: Record<string, string>;
  jsonAssertions: JsonAssertion[];
  lastJsonPreview?: string;
}

export interface MonitorCheck {
  id: string;
  monitorId: string;
  monitorName: string;
  status: MonitorStatus;
  httpStatus: number | null;
  responseTimeMs: number | null;
  dnsMs: number | null;
  tlsMs: number | null;
  errorClassification: string | null;
  targetUrlSnapshot?: string;
  isPreBaseline?: boolean;
  checkedAt: string;
}

export interface MonitorConfigEvent {
  id: string;
  action:
    | 'monitor.created'
    | 'monitor.updated'
    | 'monitor.url_changed'
    | 'monitor.paused'
    | 'monitor.resumed'
    | string;
  actorEmail: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SSLCertificate {
  id: string;
  monitorId: string;
  hostname: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  daysRemaining: number;
  hostnameMatch: boolean;
  tlsError: string | null;
  alertThresholdTriggered: 30 | 14 | 7 | 1 | null;
  lastScannedAt: string;
}

export type DNSRecordType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS';

export interface DNSRecord {
  id: string;
  domain: string;
  recordType: DNSRecordType;
  value: string;
  ttl: number;
  lastVerifiedAt: string;
}

export interface DNSHistoryItem {
  id: string;
  domain: string;
  recordType: DNSRecordType;
  previousValue: string | null;
  newValue: string;
  detectedAt: string;
}

export interface DomainInfo {
  domain: string;
  registrar: string | null;
  expiryDate: string | null;
  rdapAvailable: boolean;
  lastCheckedAt: string;
}

export interface IncidentUpdate {
  id: string;
  status: IncidentStatus;
  message: string;
  isPublic?: boolean;
  createdBy: string;
  createdAt: string;
}

export interface Incident {
  id: string;
  monitorId: string;
  monitorName: string;
  title: string;
  status: IncidentStatus;
  severity: 'critical' | 'major' | 'minor';
  startedAt: string;
  resolvedAt: string | null;
  durationMinutes: number | null;
  errorDetails: string;
  publicSummary?: string;
  isPublic?: boolean;
  resolutionNotes: string;
  updates: IncidentUpdate[];
}

export interface MaintenanceWindow {
  id: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  affectedMonitorIds: string[];
  status: 'scheduled' | 'active' | 'completed';
  isPublic?: boolean;
}

export interface StatusPageComponent {
  id: string;
  monitorId?: string;
  monitorName?: string;
  name: string;
  description: string;
  groupName?: string;
  sortOrder?: number;
  isVisible?: boolean;
  status: MonitorStatus;
  uptime90d: number | null;
  dailyBars: Array<{ date: string; status: 'up' | 'degraded' | 'down' | 'unknown' }>;
}

export interface StatusPageConfig {
  id: string;
  slug: string;
  title: string;
  description: string;
  theme: 'dark' | 'light' | 'system';
  isPublic: boolean;
  logoLabel: string;
  logoUrl?: string;
  accentColor?: string;
  brandBgColor?: string;
  createdAt?: string;
  updatedAt?: string;
  components: StatusPageComponent[];
}

export type PublicComponentStatus =
  | 'operational'
  | 'degraded'
  | 'major_outage'
  | 'maintenance'
  | 'insufficient_data';

export type PublicOverallStatus =
  | 'operational'
  | 'operational_partial_data'
  | 'degraded'
  | 'partial_outage'
  | 'major_outage'
  | 'insufficient_data';

export interface PublicDailyBar {
  date: string;
  status: 'up' | 'degraded' | 'down' | 'unknown';
  uptimePercent: number | null;
  checks: number;
}

export interface PublicStatusComponent {
  id: string;
  name: string;
  description: string;
  groupName: string;
  sortOrder: number;
  status: PublicComponentStatus;
  uptime30d: number | null;
  coverage30d: number;
  uptime90d: number | null;
  coverage90d: number;
  avgResponseMs: number | null;
  lastResponseMs: number | null;
  hasSufficientData: boolean;
  lastCheckedAt: string | null;
  dailyBars90d: PublicDailyBar[];
}

export interface PublicIncidentUpdate {
  id: string;
  status: IncidentStatus;
  message: string;
  createdAt: string;
}

export interface PublicIncident {
  id: string;
  componentName: string;
  title: string;
  status: IncidentStatus;
  severity: 'critical' | 'major' | 'minor';
  summary: string;
  startedAt: string;
  resolvedAt: string | null;
  durationMinutes: number | null;
  updates: PublicIncidentUpdate[];
}

export interface PublicMaintenanceWindow {
  id: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  status: 'scheduled' | 'active' | 'completed';
}

export interface PublicStatusPayload {
  slug: string;
  title: string;
  description: string;
  logoLabel: string;
  logoUrl: string;
  accentColor: string;
  brandBgColor: string;
  theme: 'dark' | 'light' | 'system';
  isPublic: boolean;
  overallStatus: PublicOverallStatus;
  lastUpdatedAt: string;
  lastUpdatedIst: string;
  components: PublicStatusComponent[];
  activeIncidents: PublicIncident[];
  resolvedIncidents: PublicIncident[];
  maintenanceWindows: PublicMaintenanceWindow[];
}

export type NotificationType =
  | 'downtime'
  | 'recovery'
  | 'ssl_expiry'
  | 'domain_expiry'
  | 'slow_response'
  | 'summary';

export type NotificationDeliveryStatus = 'pending' | 'sent' | 'failed';
export type NotificationChannelType = 'in_app' | 'email' | 'telegram';
export type NotificationConfigSource = 'builtin' | 'workspace' | 'server_default' | 'none';

export interface NotificationItem {
  id: string;
  monitorId: string | null;
  type: NotificationType;
  title: string;
  message: string;
  monitorName?: string | null;
  channel: NotificationChannelType;
  read: boolean;
  deliveryStatus: NotificationDeliveryStatus;
  delivered: boolean;
  deliveryError: string;
  attempts: number;
  lastAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface NotificationChannel {
  id: string;
  channelType: NotificationChannelType;
  name: string;
  configured: boolean;
  enabled: boolean;
  source: NotificationConfigSource;
  reason: string;
  cooldownMinutes: number;
  lastTestedAt: string | null;
  hasWorkspaceRecipient: boolean;
  canSendTest: boolean;
}

export type ReportType = 'daily' | 'weekly';
export type ReportRunStatus = 'pending' | 'sent' | 'failed' | 'skipped';

export interface ReportSettings {
  dailyReportEnabled: boolean;
  weeklyReportEnabled: boolean;
  reportTime: string;
  timezone: string;
  weeklyDay: number;
  aiIncidentAnalysisEnabled: boolean;
  updatedAt: string | null;
}

export interface ReportRun {
  id: string;
  reportType: ReportType;
  triggerSource: 'scheduled' | 'test';
  periodKey: string;
  windowStart: string;
  windowEnd: string;
  status: ReportRunStatus;
  stats: Record<string, unknown>;
  deliveryError: string;
  attempts: number;
  createdAt: string;
  deliveredAt: string | null;
}

export interface ReportSettingsResponse {
  settings: ReportSettings;
  geminiConfigured: boolean;
  telegramConfigured: boolean;
  canManage: boolean;
  recentReports: ReportRun[];
}

export interface AITroubleshootingResult {
  id: string;
  errorCode: string;
  observedFacts: string[];
  possibleCauses: string[];
  diagnosticSteps: string[];
  suggestedFixes: string[];
  preventionTips: string[];
  cached: boolean;
  source: 'gemini' | 'preview_sample';
  createdAt: string;
}

export interface WorkspaceMember {
  id: string;
  email: string;
  fullName: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  ipAddress: string;
  createdAt: string;
}

export interface ActiveSession {
  id: string;
  device: string;
  ipAddress: string;
  lastActiveAt: string;
  current: boolean;
}

export interface BackendHealth {
  status: 'ok' | 'degraded' | 'unavailable';
  version?: string;
  database?: string;
  geminiConfigured?: boolean;
  gmailConfigured?: boolean;
  telegramConfigured?: boolean;
}
