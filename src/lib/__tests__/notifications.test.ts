import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiError } from '../api';
import {
  canConfirmDeliverySuccess,
  fetchNotifications,
  fetchNotificationStatus,
  getChannelConfigLabel,
  getNotificationTypeLabel,
  mapApiChannelStatus,
  mapApiNotification,
  retryNotificationDelivery,
  sanitizeDisplayError,
  sendTestNotification,
  type ApiNotificationsStatusResponse,
  type ApiNotificationPayload,
  type ApiRequestFn,
} from '../notifications';

function makeNotificationPayload(overrides: Partial<ApiNotificationPayload> = {}): ApiNotificationPayload {
  return {
    id: 'ntf-101',
    monitor: 'mon-1',
    monitorName: 'Core API',
    notification_type: 'downtime',
    channel: 'telegram',
    title: 'Core API is Offline',
    message: 'HTTP 502 Bad Gateway',
    is_read: false,
    delivery_status: 'sent',
    delivered: true,
    delivery_error: '',
    attempts: 1,
    last_attempt_at: '2026-12-28T10:00:00Z',
    delivered_at: '2026-12-28T10:00:01Z',
    created_at: '2026-12-28T10:00:00Z',
    ...overrides,
  };
}

describe('notifications client helpers', () => {
  it('scrubs leaked Telegram bot tokens and bearer headers from display errors', () => {
    const raw =
      'Failed calling https://api.telegram.org/bot123456789:ABCDEFghijklmnop_12345/sendMessage with Bearer super.secret.token';
    const clean = sanitizeDisplayError(raw);
    assert.ok(!clean.includes('ABCDEFghijklmnop_12345'));
    assert.ok(!clean.includes('super.secret.token'));
    assert.ok(clean.includes('bot[REDACTED]'));
    assert.ok(clean.includes('Bearer [REDACTED]'));
  });

  it('never reports delivery success unless both delivery_status is sent and delivered is true', () => {
    const inconsistent = mapApiNotification(
      makeNotificationPayload({ delivery_status: 'sent', delivered: false })
    );
    assert.equal(inconsistent.deliveryStatus, 'failed');
    assert.equal(inconsistent.delivered, false);
    assert.equal(canConfirmDeliverySuccess(inconsistent), false);

    const confirmed = mapApiNotification(
      makeNotificationPayload({ delivery_status: 'sent', delivered: true })
    );
    assert.equal(confirmed.deliveryStatus, 'sent');
    assert.equal(canConfirmDeliverySuccess(confirmed), true);
  });

  it('fetches workspace-scoped channel configuration status accurately', async () => {
    let capturedPath = '';
    let capturedWs = '';
    const mockReq = (async (path: string, opts?: { workspaceId?: string | null }) => {
      capturedPath = path;
      capturedWs = opts?.workspaceId ?? '';
      const payload: ApiNotificationsStatusResponse = {
        workspace_id: 'ws-1',
        role: 'owner',
        can_manage_channels: true,
        channels: [
          {
            id: 'tg-1',
            channel_type: 'telegram',
            name: 'Telegram Bot Alerts',
            enabled: true,
            configured: true,
            source: 'server_default',
            reason: 'Configured via server environment variables for this workspace.',
            cooldown_minutes: 10,
            last_tested_at: null,
            has_workspace_recipient: false,
            can_send_test: true,
          },
          {
            id: 'email-1',
            channel_type: 'email',
            name: 'Gmail API',
            enabled: true,
            configured: false,
            source: 'none',
            reason: 'Missing Gmail env secrets.',
            cooldown_minutes: 15,
            last_tested_at: null,
            has_workspace_recipient: false,
            can_send_test: false,
          },
        ],
      };
      return payload;
    }) as ApiRequestFn;

    const result = await fetchNotificationStatus('ws-1', mockReq);
    assert.equal(capturedPath, '/api/v1/notifications/status/');
    assert.equal(capturedWs, 'ws-1');
    assert.equal(result.canManageChannels, true);
    assert.equal(getChannelConfigLabel(result.channels[0]), 'Configured (server default)');
    assert.equal(getChannelConfigLabel(result.channels[1]), 'Not configured');
  });

  it('sends a real POST /api/v1/notifications/test/ request and confirms sent state', async () => {
    let method = '';
    let body = '';
    const mockReq = (async (path: string, opts?: { method?: string; body?: BodyInit | null; workspaceId?: string | null }) => {
      assert.equal(path, '/api/v1/notifications/test/');
      assert.equal(opts?.workspaceId, 'ws-42');
      method = opts?.method ?? '';
      body = String(opts?.body ?? '');
      return makeNotificationPayload({
        notification_type: 'summary',
        title: 'Test notification',
        delivery_status: 'sent',
        delivered: true,
      });
    }) as ApiRequestFn;

    const res = await sendTestNotification('telegram', 'ws-42', mockReq);
    assert.equal(method, 'POST');
    assert.deepEqual(JSON.parse(body), { channel: 'telegram' });
    assert.equal(res.deliveryStatus, 'sent');
    assert.equal(res.delivered, true);
  });

  it('rejects unconfirmed test delivery instead of faking success', async () => {
    const mockReq = (async () =>
      makeNotificationPayload({
        delivery_status: 'failed',
        delivered: false,
        delivery_error: 'Telegram API error (HTTP 400): chat not found',
      })) as ApiRequestFn;

    await assert.rejects(
      () => sendTestNotification('telegram', 'ws-42', mockReq),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 502);
        assert.match(err.detail, /chat not found/i);
        return true;
      }
    );
  });

  it('retries failed notifications via POST /api/v1/notifications/<id>/retry/', async () => {
    let capturedPath = '';
    const mockReq = (async (path: string, opts?: { method?: string; workspaceId?: string | null }) => {
      capturedPath = path;
      assert.equal(opts?.method, 'POST');
      assert.equal(opts?.workspaceId, 'ws-42');
      return makeNotificationPayload({
        id: 'ntf-retry-1',
        delivery_status: 'sent',
        delivered: true,
        attempts: 2,
      });
    }) as ApiRequestFn;

    const res = await retryNotificationDelivery('ntf-retry-1', 'ws-42', mockReq);
    assert.equal(capturedPath, '/api/v1/notifications/ntf-retry-1/retry/');
    assert.equal(res.attempts, 2);
    assert.equal(res.deliveryStatus, 'sent');
  });

  it('maps domain_expiry and handles paginated notification history payloads', async () => {
    const mockReq = (async () => ({
      results: [
        makeNotificationPayload({
          id: 'ntf-dom-1',
          notification_type: 'domain_expiry',
          title: 'Domain example.com expires in 7d',
          delivery_status: 'pending',
          delivered: false,
        }),
      ],
    })) as ApiRequestFn;

    const items = await fetchNotifications('ws-1', mockReq);
    assert.equal(items.length, 1);
    assert.equal(getNotificationTypeLabel(items[0].type), 'Domain Expiry');
    assert.equal(items[0].deliveryStatus, 'pending');
    assert.equal(mapApiChannelStatus({
      id: 'c1',
      channel_type: 'telegram',
      name: 'Telegram',
      enabled: false,
      configured: true,
      source: 'workspace',
    }).channelType, 'telegram');
  });
});
