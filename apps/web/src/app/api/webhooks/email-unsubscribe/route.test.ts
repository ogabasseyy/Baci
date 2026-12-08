import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createUnsubscribeToken } from '@/lib/aws-ses/unsubscribe-token';

const getAwsSesConfigMock = vi.fn();
const recordEmailSuppressionMock = vi.fn();
const newsletterUpdates: unknown[] = [];
const campaignUpdates: unknown[] = [];

vi.mock('@/env', () => ({
  getAwsSesConfig: () => getAwsSesConfigMock(),
}));

vi.mock('@/lib/email-suppression', () => ({
  recordEmailSuppression: (...args: unknown[]) =>
    recordEmailSuppressionMock(...args),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      if (table === 'newsletter_subscribers') {
        return {
          update: (values: unknown) => ({
            eq: () => ({
              eq: async () => {
                newsletterUpdates.push(values);
                return { error: null };
              },
            }),
          }),
        };
      }
      if (table === 'email_campaigns') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: 'camp-1', unsubscribe_count: 2 },
                  error: null,
                }),
              }),
            }),
          }),
          update: (values: unknown) => ({
            eq: async () => {
              campaignUpdates.push(values);
              return { error: null };
            },
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  }),
}));

import { GET, POST } from './route';

const SECRET = 'unsub-secret-32-chars-minimum-1234';

describe('/api/webhooks/email-unsubscribe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    newsletterUpdates.length = 0;
    campaignUpdates.length = 0;
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      unsubscribeSecret: SECRET,
      configured: true,
    });
    recordEmailSuppressionMock.mockResolvedValue({ recorded: true });
  });

  it('handles RFC 8058 POST one-click unsubscribe and updates suppression + campaign stats', async () => {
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
        { method: 'POST' }
      )
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json).toMatchObject({
      success: true,
      email: 'shopper@example.com',
    });
    expect(recordEmailSuppressionMock).toHaveBeenCalledWith({
      email: 'shopper@example.com',
      merchantId: 'merchant-1',
      reason: 'unsubscribed',
      source: 'one_click_unsubscribe',
    });
    expect(newsletterUpdates[0]).toMatchObject({ status: 'unsubscribed' });
    expect(campaignUpdates[0]).toMatchObject({ unsubscribe_count: 3 });
  });

  it('rejects invalid tokens and renders confirmation HTML on valid GET', async () => {
    const badRes = await GET(
      new NextRequest(
        'http://localhost:3000/api/webhooks/email-unsubscribe?token=invalid'
      )
    );
    expect(badRes.status).toBe(400);

    const token = createUnsubscribeToken(
      { email: 'shopper@example.com', merchantId: 'merchant-1' },
      SECRET
    );
    const okRes = await GET(
      new NextRequest(
        `http://localhost:3000/api/webhooks/email-unsubscribe?token=${encodeURIComponent(token)}`
      )
    );
    const html = await okRes.text();

    expect(okRes.status).toBe(200);
    expect(html).toContain('You have been unsubscribed');
    expect(html).toContain('shopper@example.com');
  });
});
