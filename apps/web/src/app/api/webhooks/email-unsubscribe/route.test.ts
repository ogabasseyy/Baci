import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createUnsubscribeToken } from '@/lib/aws-ses/unsubscribe-token';

const getAwsSesConfigMock = vi.fn();
const forwardVerifiedEmailWebhookMock = vi.fn();

vi.mock('@/lib/aws-ses/config', () => ({
  getAwsSesConfig: () => getAwsSesConfigMock(),
}));

vi.mock('@/lib/aws-ses/forward-email-webhook', () => ({
  forwardVerifiedEmailWebhook: (...args: unknown[]) =>
    forwardVerifiedEmailWebhookMock(...args),
}));

import { GET, POST } from './route';

const SECRET = 'unsub-secret-32-chars-minimum-1234';

describe('/api/webhooks/email-unsubscribe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      unsubscribeSecret: SECRET,
      configured: true,
    });
    forwardVerifiedEmailWebhookMock.mockResolvedValue({
      forwarded: true,
      status: 202,
    });
  });

  it('forwards RFC 8058 POST one-click unsubscribe to the worker relay', async () => {
    const token = createUnsubscribeToken(
      {
        email: 'shopper@example.com',
        merchantId: 'merchant-1',
        campaignId: 'camp-1',
      },
      SECRET
    );

    const res = await POST(
      new NextRequest(
        `http://localhost:3000/api/webhooks/email-unsubscribe?token=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'List-Unsubscribe=One-Click',
        }
      )
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toMatchObject({
      success: true,
      email: 'shopper@example.com',
    });
    expect(forwardVerifiedEmailWebhookMock).toHaveBeenCalledWith({
      type: 'unsubscribe',
      payload: {
        email: 'shopper@example.com',
        merchantId: 'merchant-1',
        campaignId: 'camp-1',
      },
    });
  });

  it('returns 503 when the worker relay fails so clients can retry', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    forwardVerifiedEmailWebhookMock.mockResolvedValue({
      forwarded: false,
      reason: 'upstream_error',
      status: 502,
    });

    const token = createUnsubscribeToken(
      {
        email: 'shopper@example.com',
        merchantId: 'merchant-1',
        campaignId: 'camp-1',
      },
      SECRET
    );

    const res = await POST(
      new NextRequest(
        `http://localhost:3000/api/webhooks/email-unsubscribe?token=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'List-Unsubscribe=One-Click',
        }
      )
    );

    expect(res.status).toBe(503);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('keeps GET read-only and renders a POST confirmation form so prefetchers cannot unsubscribe users', async () => {
    const badRes = await GET(
      new NextRequest(
        'http://localhost:3000/api/webhooks/email-unsubscribe?token=invalid'
      )
    );
    expect(badRes.status).toBe(400);

    const token = createUnsubscribeToken(
      {
        email: 'shopper@example.com',
        merchantId: 'merchant-1',
        campaignId: 'camp-1',
      },
      SECRET
    );
    const okRes = await GET(
      new NextRequest(
        `http://localhost:3000/api/webhooks/email-unsubscribe?token=${encodeURIComponent(token)}`
      )
    );
    const html = await okRes.text();

    expect(okRes.status).toBe(200);
    expect(html).toContain('method="POST"');
    expect(html).toContain('Confirm Unsubscribe');
    expect(html).toContain('shopper@example.com');
    expect(forwardVerifiedEmailWebhookMock).not.toHaveBeenCalled();
  });
});
