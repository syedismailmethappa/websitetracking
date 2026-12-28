import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMaintenanceWindow,
  createStatusPage,
  fetchPublicStatusPage,
  fetchStatusPagePreview,
  getOverallStatusMeta,
  isValidSlug,
  postIncidentUpdate,
  sanitizeHexColor,
  sanitizeLogoUrl,
  sanitizeSlugInput,
  setStatusPagePublished,
  updateStatusPage,
  type ApiRequestFn,
} from '../statusPages';
import type { PublicStatusPayload } from '../../types';

test('sanitizeSlugInput and isValidSlug enforce URL-safe slugs', () => {
  assert.equal(sanitizeSlugInput('  Acme Cloud!! Status 2026  '), 'acme-cloud-status-2026');
  assert.equal(sanitizeSlugInput('---hello---world---'), 'hello-world');
  assert.equal(isValidSlug('acme-cloud'), true);
  assert.equal(isValidSlug('a'), false);
  assert.equal(isValidSlug('Bad Slug!'), false);
  assert.equal(isValidSlug('-leading-hyphen'), false);
});

test('sanitizeHexColor and sanitizeLogoUrl block unsafe values', () => {
  assert.equal(sanitizeHexColor('#22d3ee'), '#22D3EE');
  assert.equal(sanitizeHexColor('not-a-color', '#6366F1'), '#6366F1');
  assert.equal(sanitizeLogoUrl('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');
  assert.equal(sanitizeLogoUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeLogoUrl('data:image/svg+xml,<svg/>'), '');
  assert.equal(sanitizeLogoUrl(''), '');
});

test('getOverallStatusMeta reflects honest insufficient_data and partial_outage labels', () => {
  const insufficient = getOverallStatusMeta('insufficient_data');
  assert.equal(insufficient.tone, 'insufficient');
  assert.match(insufficient.label, /Insufficient/i);

  const partial = getOverallStatusMeta('partial_outage');
  assert.equal(partial.tone, 'partial');
  assert.match(partial.label, /Partial/i);

  const operationalPartial = getOverallStatusMeta('operational_partial_data');
  assert.equal(operationalPartial.tone, 'operational');
  assert.match(operationalPartial.label, /Partial Data/i);
});

test('createStatusPage, updateStatusPage, setStatusPagePublished, and preview send expected requests', async () => {
  const calls: Array<{ path: string; method?: string; workspaceId?: string | null; body?: unknown }> = [];
  const fakeApi: ApiRequestFn = async <T,>(path: string, opts: { method?: string; workspaceId?: string | null; body?: BodyInit | null } = {}) => {
    calls.push({
      path,
      method: opts.method,
      workspaceId: opts.workspaceId,
      body: typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined,
    });
    if (path.endsWith('/preview/')) {
      return {
        slug: 'acme-cloud',
        title: 'Acme Status',
        description: '',
        logoLabel: 'Acme',
        logoUrl: '',
        accentColor: '#6366F1',
        brandBgColor: '',
        theme: 'dark',
        isPublic: false,
        overallStatus: 'insufficient_data',
        lastUpdatedAt: '2026-12-28T10:00:00Z',
        lastUpdatedIst: '28 Dec 2026, 03:30 PM IST',
        components: [],
        activeIncidents: [],
        resolvedIncidents: [],
        maintenanceWindows: [],
      } as unknown as T;
    }
    return {
      id: 'sp-1',
      slug: 'acme-cloud',
      title: 'Acme Status',
      is_public: path.endsWith('/publish/'),
      components: [],
    } as unknown as T;
  };

  const created = await createStatusPage(
    {
      slug: 'acme-cloud',
      title: 'Acme Status',
      description: 'Public availability',
      logo_label: 'Acme',
      logo_url: 'https://cdn.example.com/logo.png',
      accent_color: '#22D3EE',
      brand_bg_color: '',
      theme: 'dark',
      is_public: false,
      component_configs: [
        {
          monitor_id: 'mon-1',
          display_name: 'Payments API',
          description: 'Billing endpoint',
          group_name: 'Core APIs',
          sort_order: 0,
          is_visible: true,
        },
      ],
    },
    'ws-1',
    fakeApi
  );
  assert.equal(created.id, 'sp-1');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].workspaceId, 'ws-1');

  await updateStatusPage('sp-1', { title: 'Updated Acme' }, 'ws-1', fakeApi);
  assert.equal(calls[1].path, '/api/v1/status-pages/sp-1/');
  assert.equal(calls[1].method, 'PATCH');

  const published = await setStatusPagePublished('sp-1', true, 'ws-1', fakeApi);
  assert.equal(published.isPublic, true);
  assert.equal(calls[2].path, '/api/v1/status-pages/sp-1/publish/');

  const preview = await fetchStatusPagePreview('sp-1', 'ws-1', fakeApi);
  assert.equal(preview.overallStatus, 'insufficient_data');
});

test('fetchPublicStatusPage handles 200, 404 unpublished, and 429 rate-limit cleanly', async () => {
  const samplePayload: PublicStatusPayload = {
    slug: 'acme-live',
    title: 'Acme Live',
    description: '',
    logoLabel: 'Acme',
    logoUrl: '',
    accentColor: '#6366F1',
    brandBgColor: '',
    theme: 'dark',
    isPublic: true,
    overallStatus: 'insufficient_data',
    lastUpdatedAt: '2026-12-28T10:00:00Z',
    lastUpdatedIst: '28 Dec 2026, 03:30 PM IST',
    components: [],
    activeIncidents: [],
    resolvedIncidents: [],
    maintenanceWindows: [],
  };

  const okRes = await fetchPublicStatusPage(
    'Acme-Live',
    async (input) => {
      assert.equal(String(input), 'https://api.example.com/api/v1/public/status/acme-live/');
      return new Response(JSON.stringify(samplePayload), { status: 200 });
    },
    'https://api.example.com'
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.data?.slug, 'acme-live');

  const notFound = await fetchPublicStatusPage(
    'draft-page',
    async () => new Response('{"detail":"Not found"}', { status: 404 }),
    'https://api.example.com'
  );
  assert.equal(notFound.status, 404);
  assert.equal(notFound.data, null);

  const limited = await fetchPublicStatusPage(
    'busy-page',
    async () => new Response('{"detail":"Throttled"}', { status: 429 }),
    'https://api.example.com'
  );
  assert.equal(limited.status, 429);
  assert.match(limited.error ?? '', /Too many requests/i);
});

test('postIncidentUpdate and createMaintenanceWindow send live payloads', async () => {
  const calls: string[] = [];
  const fakeApi: ApiRequestFn = async <T,>(path: string, opts: { method?: string } = {}) => {
    calls.push(`${opts.method || 'GET'} ${path}`);
    if (path.includes('/updates/')) {
      return {
        incident: {
          id: 'inc-1',
          monitor: 'mon-1',
          title: 'Latency spike',
          status: 'resolved',
          severity: 'major',
          is_public: true,
          public_summary: 'Resolved cleanly.',
          started_at: '2026-12-28T09:00:00Z',
          resolved_at: '2026-12-28T09:20:00Z',
          duration_minutes: 20,
          updates: [
            {
              id: 'u-1',
              status: 'resolved',
              message: 'Service healthy.',
              is_public: true,
              created_by: 'owner@example.com',
              created_at: '2026-12-28T09:20:00Z',
            },
          ],
        },
      } as unknown as T;
    }
    return {
      id: 'mw-1',
      title: 'DB Patch',
      description: 'Minor upgrade',
      starts_at: '2026-12-30T20:00:00Z',
      ends_at: '2026-12-30T21:00:00Z',
      status: 'scheduled',
      is_public: true,
      affected_monitor_ids: ['mon-1'],
    } as unknown as T;
  };

  const inc = await postIncidentUpdate(
    'inc-1',
    {
      status: 'resolved',
      message: 'Service healthy.',
      is_public: true,
      public_summary: 'Resolved cleanly.',
    },
    'ws-1',
    fakeApi
  );
  assert.equal(inc.status, 'resolved');
  assert.equal(inc.durationMinutes, 20);
  assert.equal(calls[0], 'POST /api/v1/incidents/inc-1/updates/');

  const mw = await createMaintenanceWindow(
    {
      title: 'DB Patch',
      description: 'Minor upgrade',
      starts_at: '2026-12-30T20:00:00Z',
      ends_at: '2026-12-30T21:00:00Z',
      status: 'scheduled',
      is_public: true,
      affected_monitor_ids: ['mon-1'],
    },
    'ws-1',
    fakeApi
  );
  assert.equal(mw.id, 'mw-1');
  assert.equal(mw.isPublic, true);
  assert.equal(calls[1], 'POST /api/v1/maintenance-windows/');
});
