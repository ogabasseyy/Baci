// @vitest-environment node
import type { AddressInfo } from 'node:net';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../apps/web/src/lib/aws-ses/webhook-processor', () => ({
  processSesWebhookEvent: vi.fn(),
}));
vi.mock('../../apps/web/src/lib/aws-ses/unsubscribe-processor', () => ({
  processEmailUnsubscribe: vi.fn(),
}));

import { createEmailWebhookServer } from './email-webhook-server';

const firstMerchant = '6b5cb8a4-5575-456c-b936-8cdfae30db74';
const secondMerchant = '62a00000-0000-4000-8000-000000000002';
const firstClient = { name: 'first' } as unknown as SupabaseClient;
const secondClient = { name: 'second' } as unknown as SupabaseClient;

describe('email-webhook-server', () => {
  let closeServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
    vi.restoreAllMocks();
  });

  async function startTestServer(overrides?: {
    handleSesEvent?: ReturnType<typeof vi.fn>;
    handleUnsubscribe?: ReturnType<typeof vi.fn>;
    runCampaign?: ReturnType<typeof vi.fn>;
  }) {
    const server = createEmailWebhookServer({
      triggerSecret: 'worker-secret-token',
      workers: new Map([
        [firstMerchant, { supabase: firstClient, runCampaign: overrides?.runCampaign }],
        [secondMerchant, { supabase: secondClient }],
      ]),
      handleSesEvent: overrides?.handleSesEvent,
      handleUnsubscribe: overrides?.handleUnsubscribe,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closeServer = () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    const { port } = server.address() as AddressInfo;
    return `http://127.0.0.1:${port}/webhook`;
  }

  it('accepts a queued campaign wake-up only for the configured merchant', async () => {
    const campaignId = 'c42a1aba-9e60-4626-951b-739b3a201ca1';
    const run = vi.fn(async () => 0);
    const url = new URL('./trigger', await startTestServer({ runCampaign: run }));
    const post = (merchant: string) => fetch(url, {
      method: 'POST',
      headers: { authorization: 'Bearer worker-secret-token' },
      body: JSON.stringify({ campaignId, merchantId: merchant, source: 'api' }),
    });

    expect((await post('other-merchant')).status).toBe(403);
    expect(run).not.toHaveBeenCalled();
    expect((await post(firstMerchant)).status).toBe(202);
    expect(run).toHaveBeenCalledWith(campaignId);
  });

  it('authenticates bearer token and dispatches ses_event and unsubscribe payloads', async () => {
    const handleSesEvent = vi.fn(async () => ({ matchedDelivery: true }));
    const handleUnsubscribe = vi.fn(async () => ({ incremented: true }));
    const url = await startTestServer({ handleSesEvent, handleUnsubscribe });

    const sesRes = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: 'Bearer worker-secret-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        type: 'ses_event',
        event: {
          eventType: 'Bounce',
          messageId: 'ses-1',
          merchantIdTag: secondMerchant,
          recipients: ['bad@example.com'],
          isPermanent: true,
        },
      }),
    });
    expect(sesRes.status).toBe(200);
    expect(await sesRes.json()).toEqual({ ok: true, matchedDelivery: true });
    expect(handleSesEvent).toHaveBeenCalledExactlyOnceWith(
      secondClient,
      expect.objectContaining({ messageId: 'ses-1' })
    );

    const unsubRes = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: 'Bearer worker-secret-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        type: 'unsubscribe',
        payload: {
          email: 'leave@example.com',
          merchantId: secondMerchant,
          campaignId: 'camp-1',
        },
      }),
    });
    expect(unsubRes.status).toBe(200);
    expect(await unsubRes.json()).toEqual({ ok: true, incremented: true });
    expect(handleUnsubscribe).toHaveBeenCalledExactlyOnceWith(
      secondClient,
      expect.objectContaining({ merchantId: secondMerchant })
    );
  });

  it('rejects unauthorized requests, invalid payloads, and propagates processor failures as 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const handleSesEvent = vi.fn(async () => {
      throw new Error('db unreachable');
    });
    const url = await startTestServer({ handleSesEvent });

    const unauthRes = await fetch(url, {
      method: 'POST',
      headers: { authorization: 'Bearer wrong-token' },
      body: JSON.stringify({ type: 'ses_event' }),
    });
    expect(unauthRes.status).toBe(401);

    const invalidRes = await fetch(url, {
      method: 'POST',
      headers: { authorization: 'Bearer worker-secret-token' },
      body: JSON.stringify({ type: 'unknown' }),
    });
    expect(invalidRes.status).toBe(400);

    const errRes = await fetch(url, {
      method: 'POST',
      headers: { authorization: 'Bearer worker-secret-token' },
      body: JSON.stringify({
        type: 'ses_event',
        event: {
          eventType: 'Complaint',
          messageId: 'ses-2',
          recipients: ['spam@example.com'],
        },
      }),
    });
    expect(errRes.status).toBe(500);
  });

  it('requires a matching merchant or a persisted receipt for an untagged notification', async () => {
    const handleSesEvent = vi.fn(async (db: SupabaseClient) => ({
      matchedDelivery: db === secondClient,
    }));
    const handleUnsubscribe = vi.fn();
    const url = await startTestServer({ handleSesEvent, handleUnsubscribe });
    const post = (body: object) => fetch(url, {
      method: 'POST',
      headers: { authorization: 'Bearer worker-secret-token' },
      body: JSON.stringify(body),
    });
    const unknownMerchant = '62a00000-0000-4000-8000-000000000003';
    const event = { eventType: 'Delivery', messageId: 'legacy-receipt', recipients: [] };

    expect((await post({
      type: 'ses_event', event: { ...event, merchantIdTag: unknownMerchant },
    })).status).toBe(503);
    expect((await post({
      type: 'unsubscribe', payload: { email: 'test@example.com', merchantId: unknownMerchant },
    })).status).toBe(503);
    expect(handleSesEvent).not.toHaveBeenCalled();
    expect(handleUnsubscribe).not.toHaveBeenCalled();

    expect((await post({ type: 'ses_event', event })).status).toBe(200);
    expect(handleSesEvent).toHaveBeenNthCalledWith(1, firstClient, event);
    expect(handleSesEvent).toHaveBeenNthCalledWith(2, secondClient, event);
  });

  it('returns retryable 503 when an SES event arrives before delivery persistence', async () => {
    const handleSesEvent = vi.fn(async () => ({ matchedDelivery: false }));
    const url = await startTestServer({ handleSesEvent });

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: 'Bearer worker-secret-token',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        type: 'ses_event',
        event: {
          eventType: 'Bounce',
          messageId: 'ses-pending',
          recipients: ['early@example.com'],
          isPermanent: true,
        },
      }),
    });

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      ok: false,
      matchedDelivery: false,
      retryable: true,
    });
  });
});
