import { afterEach, describe, expect, it, vi } from 'vitest';
import { forwardVerifiedEmailWebhook } from './forward-email-webhook';

describe('forwardVerifiedEmailWebhook', () => {
  const snapshot = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in snapshot)) delete process.env[key];
    }
    Object.assign(process.env, snapshot);
  });

  it('returns not_configured when worker URL or secret is missing', async () => {
    delete process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_URL;
    delete process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET;

    const result = await forwardVerifiedEmailWebhook({
      type: 'unsubscribe',
      payload: { email: 'a@example.com', merchantId: 'm-1' },
    });
    expect(result).toEqual({ forwarded: false, reason: 'not_configured' });
  });

  it('posts verified payload to /webhook with bearer auth', async () => {
    process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_URL =
      'https://worker.usebaci.com/email';
    process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET = 'top-secret';
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('{}', { status: 200 }));

    const result = await forwardVerifiedEmailWebhook(
      {
        type: 'unsubscribe',
        payload: { email: 'a@example.com', merchantId: 'm-1' },
      },
      fetchMock as unknown as typeof fetch
    );

    expect(result).toEqual({ forwarded: true, status: 200 });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://worker.usebaci.com/email/webhook',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: 'Bearer top-secret',
        }),
      })
    );
  });

  it('returns upstream_error when worker rejects the webhook', async () => {
    process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_URL =
      'https://worker.usebaci.com/email';
    process.env.EMAIL_CAMPAIGN_WORKER_TRIGGER_SECRET = 'top-secret';
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('db down', { status: 503 }));

    const result = await forwardVerifiedEmailWebhook(
      {
        type: 'unsubscribe',
        payload: { email: 'a@example.com', merchantId: 'm-1' },
      },
      fetchMock as unknown as typeof fetch
    );

    expect(result).toEqual({
      forwarded: false,
      reason: 'upstream_error',
      status: 503,
      message: 'db down',
    });
  });
});
