import type {
  Incident,
  IncidentStatus,
  IncidentUpdate,
  MaintenanceWindow,
  PublicOverallStatus,
  PublicStatusPayload,
  StatusPageConfig,
} from '../types';
import { API_ORIGIN, IS_API_CONFIGURED, apiRequest } from './api';

export type ApiRequestFn = typeof apiRequest;

export interface ApiStatusPageComponentPayload {
  id: string;
  monitor_id: string;
  monitor_name?: string;
  display_name: string;
  description?: string;
  group_name?: string;
  sort_order?: number;
  is_visible?: boolean;
  status?: string;
}

export interface ApiStatusPagePayload {
  id: string;
  slug: string;
  title: string;
  description?: string;
  logo_label?: string;
  logo_url?: string;
  accent_color?: string;
  brand_bg_color?: string;
  theme?: 'dark' | 'light' | 'system';
  is_public?: boolean;
  components?: ApiStatusPageComponentPayload[];
  created_at?: string;
  updated_at?: string;
}

export interface StatusPageComponentInput {
  monitor_id: string;
  display_name: string;
  description: string;
  group_name: string;
  sort_order: number;
  is_visible: boolean;
}

export interface StatusPageWriteInput {
  slug: string;
  title: string;
  description: string;
  logo_label: string;
  logo_url: string;
  accent_color: string;
  brand_bg_color: string;
  theme: 'dark' | 'light' | 'system';
  is_public: boolean;
  component_configs: StatusPageComponentInput[];
}

export interface ApiIncidentUpdatePayload {
  id: string;
  status: IncidentStatus;
  message: string;
  is_public?: boolean;
  created_by: string;
  created_at: string;
}

export interface ApiIncidentPayload {
  id: string;
  monitor: string;
  monitorName?: string;
  title: string;
  status: IncidentStatus;
  severity: 'critical' | 'major' | 'minor';
  error_details?: string;
  public_summary?: string;
  is_public?: boolean;
  resolution_notes?: string;
  started_at: string;
  resolved_at?: string | null;
  duration_minutes?: number | null;
  updates?: ApiIncidentUpdatePayload[];
}

export interface ApiMaintenancePayload {
  id: string;
  title: string;
  description?: string;
  starts_at: string;
  ends_at: string;
  status: 'scheduled' | 'active' | 'completed';
  is_public?: boolean;
  affected_monitor_ids?: string[];
}

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,100}[a-z0-9]?$/;

export function sanitizeSlugInput(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 102);
}

export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

export function sanitizeHexColor(raw: string | undefined, fallback = '#6366F1'): string {
  const val = String(raw || '').trim();
  return HEX_COLOR_RE.test(val) ? val.toUpperCase() : fallback;
}

export function sanitizeLogoUrl(raw: string | undefined): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

export function getOverallStatusMeta(status: PublicOverallStatus): {
  label: string;
  description: string;
  tone: 'operational' | 'degraded' | 'partial' | 'major' | 'insufficient';
} {
  switch (status) {
    case 'operational':
      return {
        label: 'All Systems Operational',
        description: 'All monitored public services are responding normally.',
        tone: 'operational',
      };
    case 'operational_partial_data':
      return {
        label: 'Operational (Partial Data)',
        description:
          'Services with recorded checks are responding normally. Some services do not have monitoring history yet.',
        tone: 'operational',
      };
    case 'degraded':
      return {
        label: 'Degraded Performance',
        description: 'One or more public services are experiencing elevated response times.',
        tone: 'degraded',
      };
    case 'partial_outage':
      return {
        label: 'Partial System Outage',
        description: 'Some monitored public services are currently unavailable.',
        tone: 'partial',
      };
    case 'major_outage':
      return {
        label: 'Major System Outage',
        description: 'Most or all monitored public services are currently unavailable.',
        tone: 'major',
      };
    default:
      return {
        label: 'Insufficient Monitoring Data',
        description:
          'No check results have been recorded yet for these services. Unobserved periods are never assumed operational.',
        tone: 'insufficient',
      };
  }
}

export function mapApiStatusPage(raw: ApiStatusPagePayload): StatusPageConfig {
  return {
    id: raw.id,
    slug: raw.slug,
    title: raw.title,
    description: raw.description ?? '',
    logoLabel: raw.logo_label ?? raw.title,
    logoUrl: sanitizeLogoUrl(raw.logo_url),
    accentColor: sanitizeHexColor(raw.accent_color, '#6366F1'),
    brandBgColor: raw.brand_bg_color ? sanitizeHexColor(raw.brand_bg_color, '') : '',
    theme: raw.theme ?? 'dark',
    isPublic: Boolean(raw.is_public),
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    components: (raw.components ?? []).map((c) => ({
      id: c.id,
      monitorId: c.monitor_id,
      monitorName: c.monitor_name ?? c.display_name,
      name: c.display_name,
      description: c.description ?? '',
      groupName: c.group_name || 'Core Services',
      sortOrder: typeof c.sort_order === 'number' ? c.sort_order : 0,
      isVisible: c.is_visible !== false,
      status: (c.status as StatusPageConfig['components'][number]['status']) || 'unknown',
      uptime90d: null,
      dailyBars: [],
    })),
  };
}

export function mapApiIncident(raw: ApiIncidentPayload): Incident {
  return {
    id: raw.id,
    monitorId: raw.monitor,
    monitorName: raw.monitorName ?? 'Monitor',
    title: raw.title,
    status: raw.status,
    severity: raw.severity,
    errorDetails: raw.error_details ?? '',
    publicSummary: raw.public_summary ?? '',
    isPublic: raw.is_public !== false,
    resolutionNotes: raw.resolution_notes ?? '',
    startedAt: raw.started_at,
    resolvedAt: raw.resolved_at ?? null,
    durationMinutes: raw.duration_minutes ?? null,
    updates: (raw.updates ?? []).map((u): IncidentUpdate => ({
      id: u.id,
      status: u.status,
      message: u.message,
      isPublic: u.is_public !== false,
      createdBy: u.created_by,
      createdAt: u.created_at,
    })),
  };
}

export function mapApiMaintenance(raw: ApiMaintenancePayload): MaintenanceWindow {
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description ?? '',
    startsAt: raw.starts_at,
    endsAt: raw.ends_at,
    status: raw.status,
    isPublic: raw.is_public !== false,
    affectedMonitorIds: raw.affected_monitor_ids ?? [],
  };
}

export async function fetchStatusPages(
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<StatusPageConfig[]> {
  const data = await requestFn<ApiStatusPagePayload[] | { results: ApiStatusPagePayload[] }>(
    '/api/v1/status-pages/',
    { workspaceId }
  );
  const rows = Array.isArray(data) ? data : data.results ?? [];
  return rows.map(mapApiStatusPage);
}

export async function createStatusPage(
  input: StatusPageWriteInput,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<StatusPageConfig> {
  const data = await requestFn<ApiStatusPagePayload>('/api/v1/status-pages/', {
    method: 'POST',
    workspaceId,
    body: JSON.stringify(input),
  });
  return mapApiStatusPage(data);
}

export async function updateStatusPage(
  id: string,
  input: Partial<StatusPageWriteInput>,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<StatusPageConfig> {
  const data = await requestFn<ApiStatusPagePayload>(`/api/v1/status-pages/${id}/`, {
    method: 'PATCH',
    workspaceId,
    body: JSON.stringify(input),
  });
  return mapApiStatusPage(data);
}

export async function deleteStatusPage(
  id: string,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<void> {
  await requestFn<void>(`/api/v1/status-pages/${id}/`, {
    method: 'DELETE',
    workspaceId,
  });
}

export async function setStatusPagePublished(
  id: string,
  publish: boolean,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<StatusPageConfig> {
  const action = publish ? 'publish' : 'unpublish';
  const data = await requestFn<ApiStatusPagePayload>(`/api/v1/status-pages/${id}/${action}/`, {
    method: 'POST',
    workspaceId,
  });
  return mapApiStatusPage(data);
}

export async function fetchStatusPagePreview(
  id: string,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<PublicStatusPayload> {
  return requestFn<PublicStatusPayload>(`/api/v1/status-pages/${id}/preview/`, {
    workspaceId,
  });
}

export async function fetchPublicStatusPage(
  slug: string,
  fetchImpl: typeof fetch = fetch,
  baseUrlOverride?: string
): Promise<{ status: number; data: PublicStatusPayload | null; error?: string }> {
  const baseUrl = (baseUrlOverride ?? API_ORIGIN).replace(/\/+$/, '');
  if (!baseUrl && !IS_API_CONFIGURED && fetchImpl === fetch) {
    return { status: 503, data: null, error: 'Backend API origin is not configured.' };
  }
  const safeSlug = encodeURIComponent(slug.trim().toLowerCase());
  const url = baseUrl ? `${baseUrl}/api/v1/public/status/${safeSlug}/` : `/api/v1/public/status/${safeSlug}/`;
  const resp = await fetchImpl(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (resp.status === 404) {
    return { status: 404, data: null, error: 'Status page not found or not published.' };
  }
  if (resp.status === 429) {
    return { status: 429, data: null, error: 'Too many requests. Please wait a moment and try again.' };
  }
  if (!resp.ok) {
    return { status: resp.status, data: null, error: `Unable to load status page (HTTP ${resp.status}).` };
  }
  const json = (await resp.json()) as PublicStatusPayload;
  return { status: 200, data: json };
}

export async function fetchIncidents(
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<Incident[]> {
  const data = await requestFn<ApiIncidentPayload[] | { results: ApiIncidentPayload[] }>(
    '/api/v1/incidents/',
    { workspaceId }
  );
  const rows = Array.isArray(data) ? data : data.results ?? [];
  return rows.map(mapApiIncident);
}

export async function postIncidentUpdate(
  incidentId: string,
  input: { status: IncidentStatus; message: string; is_public: boolean; public_summary?: string },
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<Incident> {
  const data = await requestFn<{ incident: ApiIncidentPayload }>(
    `/api/v1/incidents/${incidentId}/updates/`,
    {
      method: 'POST',
      workspaceId,
      body: JSON.stringify(input),
    }
  );
  return mapApiIncident(data.incident);
}

export async function updateIncidentVisibility(
  incidentId: string,
  input: { is_public?: boolean; public_summary?: string },
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<Incident> {
  const data = await requestFn<ApiIncidentPayload>(`/api/v1/incidents/${incidentId}/`, {
    method: 'PATCH',
    workspaceId,
    body: JSON.stringify(input),
  });
  return mapApiIncident(data);
}

export async function fetchMaintenanceWindows(
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<MaintenanceWindow[]> {
  const data = await requestFn<ApiMaintenancePayload[] | { results: ApiMaintenancePayload[] }>(
    '/api/v1/maintenance-windows/',
    { workspaceId }
  );
  const rows = Array.isArray(data) ? data : data.results ?? [];
  return rows.map(mapApiMaintenance);
}

export async function createMaintenanceWindow(
  input: {
    title: string;
    description: string;
    starts_at: string;
    ends_at: string;
    status: 'scheduled' | 'active' | 'completed';
    is_public: boolean;
    affected_monitor_ids?: string[];
  },
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<MaintenanceWindow> {
  const data = await requestFn<ApiMaintenancePayload>('/api/v1/maintenance-windows/', {
    method: 'POST',
    workspaceId,
    body: JSON.stringify(input),
  });
  return mapApiMaintenance(data);
}

export async function deleteMaintenanceWindow(
  id: string,
  workspaceId?: string | null,
  requestFn: ApiRequestFn = apiRequest
): Promise<void> {
  await requestFn<void>(`/api/v1/maintenance-windows/${id}/`, {
    method: 'DELETE',
    workspaceId,
  });
}
