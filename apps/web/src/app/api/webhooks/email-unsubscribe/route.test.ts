import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createUnsubscribeToken } from '@/lib/aws-ses/unsubscribe-token';

const getAwsSesConfigMock = vi.fn();
const recordEmailSuppressionMock = vi.fn();
const newsletterUpdates: unknown[] = [];
const deliveryUpdates: unknown[] = [];
const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
let transitionedDelivery: { id: string } | null = { id: 'del-1' };
let deliveryUpdateError: { message: string } | null = null;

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
      if (table === 'email_campaign_deliveries') {
        return {
          update: (values: unknown) => {
            deliveryUpdates.push(values);
            const chain = {
              eq: () => chain,
              in: () => chain,
              neq: () => chain,
              select: () => ({
                maybeSingle: async () => ({
                  data: deliveryUpdateError ? null : transitionedDelivery,
                  error: deliveryUpdateError,
                }),
              }),
            };
            return chain;
          },
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: (fn: string, params: Record<string, unknown>) => {
      rpcCalls.push({ fn, params });
      return {
        single: async () => ({ data: { unsubscribe_count: 3 }, error: null }),
      };
    },
  }),
}));

import { GET, POST } from './route';

const SECRET = 'unsub-secret-32-chars-minimum-1234';

describe('/api/webhooks/email-unsubscribe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    newsletterUpdates.length = 0;
    deliveryUpdates.length = 0;
    rpcCalls.length = 0;
    transitionedDelivery = { id: 'del-1' };
    deliveryUpdateError = null;
    getAwsSesConfigMock.mockReturnValue({
      region: 'eu-west-1',
      unsubscribeSecret: SECRET,
      configured: true,
    });
    recordEmailSuppressionMock.mockResolvedValue({ recorded: true });
  });

  it('handles RFC 8058 POST one-click unsubscribe with CHECK-valid suppressed delivery status', async () => {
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
    expect(deliveryUpdates[0]).toMatchObject({ status: 'suppressed' });
    expect(rpcCalls).toEqual([
      {
        fn: 'increment_email_campaign_counter',
        params: { p_campaign_id: 'camp-1', p_counter: 'unsubscribe_count' },
      },
    ]);
  });

  it('does not increment unsubscribe_count when delivery update returns a database error', async () => {
    deliveryUpdateError = { message: 'constraint violation' };
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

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

    expect(res.status).toBe(200);
    expect(rpcCalls).toHaveLength(0);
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
    expect(recordEmailSuppressionMock).not.toHaveBeenCalled();
    expect(newsletterUpdates).toHaveLength(0);
    expect(deliveryUpdates).toHaveLength(0);
    expect(rpcCalls).toHaveLength(0);
  });
});
