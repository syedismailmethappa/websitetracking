import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPORT_TYPE_OPTIONS,
  buildReportQueryString,
  fetchAuthenticatedReportBlob,
  parseContentDispositionFilename,
  sanitizeReportFilename,
  sendReportPdfToTelegram,
  validateReportDateRange,
  type ApiRequestFn,
} from '../reports';

test('supports all seven required report types', () => {
  const keys = REPORT_TYPE_OPTIONS.map((o) => o.value).sort();
  assert.deepEqual(keys, [
    'custom',
    'daily',
    'incidents',
    'monitor',
    'monthly',
    'ssl_domain',
    'weekly',
  ]);
});

test('validateReportDateRange enforces ordered ranges and 92-day ceiling', () => {
  assert.equal(validateReportDateRange('2026-12-01', '2026-12-28'), null);
  assert.match(validateReportDateRange('2026-12-28', '2026-12-01') ?? '', /after start date/i);
  assert.match(validateReportDateRange('2026-01-01', '2026-12-01') ?? '', /92 days/i);
});

test('sanitizeReportFilename and Content-Disposition parsing prevent unsafe filenames', () => {
  assert.equal(sanitizeReportFilename('report/../../evil\r\nname', 'pdf'), 'report-..-..-evil-name.pdf');
  assert.equal(
    parseContentDispositionFilename('attachment; filename="pulsewatch-weekly-acme.pdf"', 'fallback.pdf'),
    'pulsewatch-weekly-acme.pdf'
  );
  assert.equal(parseContentDispositionFilename(null, 'fallback.csv'), 'fallback.csv');
});

test('buildReportQueryString serializes parameters accurately', () => {
  const qs = buildReportQueryString({
    reportType: 'monitor',
    startDate: '2026-12-01',
    endDate: '2026-12-28',
    monitorId: 'mon-123',
    includeAi: true,
    dataset: 'checks',
    inline: true,
  });
  const parsed = new URLSearchParams(qs);
  assert.equal(parsed.get('report_type'), 'monitor');
  assert.equal(parsed.get('monitor_id'), 'mon-123');
  assert.equal(parsed.get('include_ai'), 'true');
  assert.equal(parsed.get('dataset'), 'checks');
  assert.equal(parsed.get('inline'), '1');
});

test('fetchAuthenticatedReportBlob handles PDF/CSV downloads and error payloads cleanly', async () => {
  const ok = await fetchAuthenticatedReportBlob(
    'pdf',
    { reportType: 'weekly' },
    'ws-1',
    async (input, init) => {
      assert.match(String(input), /\/api\/v1\/reports\/export\/pdf\/\?report_type=weekly/);
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('X-Workspace-Id'), 'ws-1');
      return new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="weekly.pdf"',
        },
      });
    },
    'https://api.example.com'
  );
  assert.equal(ok.filename, 'weekly.pdf');
  assert.equal(ok.blob.size, 4);

  await assert.rejects(
    () =>
      fetchAuthenticatedReportBlob(
        'csv',
        { reportType: 'custom', startDate: '2025-01-01', endDate: '2026-01-01' },
        'ws-1',
        async () => new Response('{"date_range":["Report date range cannot exceed 92 days."]}', { status: 400 }),
        'https://api.example.com'
      ),
    /92 days/
  );
});

test('sendReportPdfToTelegram posts report parameters to Django endpoint', async () => {
  let captured: { path?: string; method?: string; workspaceId?: string | null; body?: unknown } = {};
  const fakeApi: ApiRequestFn = async <T,>(path: string, opts: { method?: string; workspaceId?: string | null; body?: BodyInit | null } = {}) => {
    captured = {
      path,
      method: opts.method,
      workspaceId: opts.workspaceId,
      body: typeof opts.body === 'string' ? JSON.parse(opts.body) : undefined,
    };
    return { id: 'run-1', status: 'sent', report_type: 'monthly' } as unknown as T;
  };
  const res = await sendReportPdfToTelegram(
    { reportType: 'monthly', startDate: '2026-11-28', endDate: '2026-12-28', includeAi: true },
    'ws-99',
    fakeApi
  );
  assert.equal(res.status, 'sent');
  assert.equal(captured.path, '/api/v1/reports/send-telegram/');
  assert.equal(captured.method, 'POST');
  assert.equal(captured.workspaceId, 'ws-99');
});
