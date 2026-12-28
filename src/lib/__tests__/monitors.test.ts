import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMonitorPatchPayload,
  deleteMonitor,
  fetchMonitorChecks,
  fetchMonitorConfigHistory,
  formatConfigEventLabel,
  isMonitorPaused,
  isViewerRole,
  parseStatusCodes,
  parseTagsInput,
  pauseMonitor,
  resumeMonitor,
  updateMonitor,
  validateMonitorForm,
} from '../monitors.ts';
import type { Monitor } from '../../types/index.ts';

function makeMonitor(overrides: Partial<Monitor> = {}): Monitor {
  return {
    id: 'mon-123',
    name: 'Payments API',
    url: 'https://api.example.com/health',
    type: 'api',
    method: 'GET',
    expectedStatusCodes: [200, 204],
    timeoutSeconds: 10,
    intervalMinutes: 5,
    retryThreshold: 2,
    recoveryThreshold: 2,
    responseThresholdMs: 1000,
    tags: ['production', 'billing'],
    status: 'online',
    uptime24h: 99.9,
    uptime7d: 99.5,
    uptime30d: 99.2,
    coveragePercent: 98,
    avgResponseMs: 180,
    lastStatusCode: 200,
    dnsResolutionMs: 12,
    tlsHandshakeMs: 30,
    lastErrorClass: null,
    lastCheckedAt: '2026-12-28T05:00:00Z',
    notifyOnDown: true,
    notifyOnRecovery: true,
    notifyOnSlow: true,
    hasCredential: true,
    credentialOriginMismatch: false,
    isActive: true,
    baselineStartedAt: null,
    historicalChecksCount: 0,
    customHeaders: {},
    jsonAssertions: [],
    ...overrides,
  };
}

test('parseStatusCodes validates and deduplicates HTTP status codes', () => {
  assert.deepEqual(parseStatusCodes('200, 204, 200'), [200, 204]);
  assert.equal(parseStatusCodes(''), null);
  assert.equal(parseStatusCodes('99, 200'), null);
  assert.equal(parseStatusCodes('600'), null);
  assert.equal(parseStatusCodes('200, abc'), null);
  assert.equal(parseStatusCodes('20'), null);
});

test('parseTagsInput trims, deduplicates case-insensitively, and caps length/count', () => {
  assert.deepEqual(parseTagsInput(' prod, Billing, PROD, api '), ['prod', 'Billing', 'api']);
  const many = Array.from({ length: 20 }, (_, i) => `tag-${i}`).join(', ');
  assert.equal(parseTagsInput(many).length, 15);
  assert.equal(parseTagsInput('x'.repeat(80))[0].length, 40);
});

test('validateMonitorForm checks all editable monitor fields', () => {
  const valid = validateMonitorForm({
    name: 'Checkout Web',
    url: 'https://checkout.example.com/status',
    method: 'HEAD',
    intervalMinutes: 15,
    timeoutSeconds: 12,
    expectedCodesInput: '200, 301',
    responseThresholdMs: 1500,
    retryThreshold: 3,
    tagsInput: 'critical, web',
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.parsedCodes, [200, 301]);
  assert.deepEqual(valid.parsedTags, ['critical', 'web']);

  const invalid = validateMonitorForm({
    name: '   ',
    url: 'ftp://internal.local/file',
    method: 'GET',
    intervalMinutes: 5,
    timeoutSeconds: 1,
    expectedCodesInput: '999',
    responseThresholdMs: 50,
    retryThreshold: 9,
    tagsInput: '',
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.name);
  assert.ok(invalid.errors.url);
  assert.ok(invalid.errors.timeout_seconds);
  assert.ok(invalid.errors.expected_status_codes);
  assert.ok(invalid.errors.response_threshold_ms);
  assert.ok(invalid.errors.retry_threshold);
});

test('buildMonitorPatchPayload builds minimal diff and never attaches blank credentials', () => {
  const base = makeMonitor();

  const unchanged = buildMonitorPatchPayload(base, {
    name: base.name,
    url: base.url,
    method: base.method,
    intervalMinutes: base.intervalMinutes,
    timeoutSeconds: base.timeoutSeconds,
    expectedCodesInput: '204, 200',
    responseThresholdMs: base.responseThresholdMs,
    retryThreshold: base.retryThreshold,
    tagsInput: 'production, billing',
    credentialValue: '   ',
  });
  assert.deepEqual(unchanged.payload, {});
  assert.equal(unchanged.urlChanged, false);

  const changed = buildMonitorPatchPayload(base, {
    name: 'Payments API v2',
    url: 'https://v2.example.com/health',
    method: 'HEAD',
    intervalMinutes: 10,
    timeoutSeconds: 15,
    expectedCodesInput: '200',
    responseThresholdMs: 2000,
    retryThreshold: 4,
    tagsInput: 'v2, core',
  });
  assert.equal(changed.urlChanged, true);
  assert.deepEqual(changed.payload, {
    name: 'Payments API v2',
    url: 'https://v2.example.com/health',
    http_method: 'HEAD',
    interval_minutes: 10,
    timeout_seconds: 15,
    response_threshold_ms: 2000,
    retry_threshold: 4,
    expected_status_codes: [200],
    tags: ['v2', 'core'],
  });
  assert.equal('credentialValue' in changed.payload, false);
});

test('isViewerRole, isMonitorPaused, and formatConfigEventLabel behave accurately', () => {
  assert.equal(isViewerRole('viewer'), true);
  assert.equal(isViewerRole('member'), false);
  assert.equal(isViewerRole('admin'), false);
  assert.equal(isViewerRole('owner'), false);

  assert.equal(isMonitorPaused(makeMonitor({ status: 'paused', isActive: true })), true);
  assert.equal(isMonitorPaused(makeMonitor({ status: 'online', isActive: false })), true);
  assert.equal(isMonitorPaused(makeMonitor({ status: 'online', isActive: true })), false);

  const formatted = formatConfigEventLabel({
    id: 'ev-1',
    action: 'monitor.url_changed',
    actorEmail: 'owner@example.com',
    metadata: {
      previous_url: 'https://old.example.com/health',
      new_url: 'https://new.example.com/health',
      credential_origin_mismatch: true,
    },
    createdAt: '2026-12-28T06:00:00Z',
  });
  assert.match(formatted.title, /baseline/i);
  assert.match(formatted.detail, /old\.example\.com/);
  assert.match(formatted.detail, /new\.example\.com/);
  assert.match(formatted.detail, /Origin changed/i);
});

test('monitor management API helpers hit real Django endpoints with workspace header', async () => {
  const calls: Array<{ path: string; method: string; ws?: string; body: string | null }> = [];

  const mockRequest = (async (path: string, init?: { method?: string; workspaceId?: string; body?: BodyInit | null }) => {
    calls.push({
      path,
      method: init?.method || 'GET',
      ws: init?.workspaceId,
      body: typeof init?.body === 'string' ? init.body : null,
    });

    if (init?.method === 'DELETE') {
      return undefined;
    }
    if (path.includes('/checks/')) {
      return [
        {
          id: 'chk-1',
          monitor: 'mon-123',
          status: 'online',
          http_status: 200,
          response_time_ms: 145,
          dns_ms: 8,
          tls_ms: 21,
          error_classification: '',
          target_url_snapshot: 'https://api.example.com/health',
          is_pre_baseline: true,
          checked_at: '2026-12-28T04:00:00Z',
        },
      ];
    }
    if (path.includes('/config-history/')) {
      return [
        {
          id: 'log-1',
          action: 'monitor.updated',
          actor_email: 'admin@example.com',
          metadata: { changed_fields: ['interval_minutes'] },
          created_at: '2026-12-28T05:00:00Z',
        },
      ];
    }
    return {
      id: 'mon-123',
      name: 'Payments API',
      url: 'https://api.example.com/health',
      monitor_type: 'api',
      http_method: 'GET',
      status: path.endsWith('/pause/') ? 'paused' : 'pending',
      is_active: !path.endsWith('/pause/'),
    };
  }) as unknown as import('../monitors.ts').ApiRequestFn;

  await updateMonitor('mon-123', { interval_minutes: 10 }, 'ws-abc', mockRequest);
  const paused = await pauseMonitor('mon-123', 'ws-abc', mockRequest);
  const resumed = await resumeMonitor('mon-123', 'ws-abc', mockRequest);
  const checks = await fetchMonitorChecks('mon-123', 'Payments API', 'ws-abc', 25, mockRequest);
  const history = await fetchMonitorConfigHistory('mon-123', 'ws-abc', mockRequest);
  await deleteMonitor('mon-123', 'ws-abc', mockRequest);

  assert.equal(paused.status, 'paused');
  assert.equal(paused.isActive, false);
  assert.equal(resumed.status, 'pending');
  assert.equal(checks[0].isPreBaseline, true);
  assert.equal(checks[0].targetUrlSnapshot, 'https://api.example.com/health');
  assert.equal(history[0].action, 'monitor.updated');

  assert.equal(calls.length, 6);
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].path, '/api/v1/monitors/mon-123/');
  assert.equal(calls[0].body, JSON.stringify({ interval_minutes: 10 }));
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].path, '/api/v1/monitors/mon-123/pause/');
  assert.equal(calls[2].method, 'POST');
  assert.equal(calls[2].path, '/api/v1/monitors/mon-123/resume/');
  assert.equal(calls[3].method, 'GET');
  assert.equal(calls[3].path, '/api/v1/monitors/mon-123/checks/?limit=25');
  assert.equal(calls[4].method, 'GET');
  assert.equal(calls[4].path, '/api/v1/monitors/mon-123/config-history/');
  assert.equal(calls[5].method, 'DELETE');
  assert.equal(calls[5].path, '/api/v1/monitors/mon-123/');
  for (const c of calls) {
    assert.equal(c.ws, 'ws-abc');
  }
});
