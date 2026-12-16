import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock('@/lib/zeptomail', () => ({ sendEmail }));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { sendDeliveredNotification } from './order-fulfillment-delivered-sender';

const merchant = {
  id: 'merchant-1',
  business_name: 'Store',
  slug: 'store',
  support_email: null,
  email_sender_name: null,
  email: null,
};
const order = {
  id: 'order-1',
  customer_name: 'Customer',
  customer_email: 'customer@example.com',
  order_number: 'ORDER-1',
  order_items: [],
  shipping_status: 'delivered' as const,
};

describe('sendDeliveredNotification', () => {
  beforeEach(() => vi.clearAllMocks());

  it('skips orders without a valid customer email and preserves rating context', async () => {
    const beforeProviderDispatch = vi.fn();
    const result = await sendDeliveredNotification({
      beforeProviderDispatch,
      merchantId: 'merchant-1',
      featureSettings: { google_place_id: 'place-1' },
      merchant,
      order: { ...order, customer_email: null },
    });
    expect(result).toEqual({
      status: 'skipped',
      reason: 'missing_customer_email',
      hasGoogleRating: true,
    });
    expect(beforeProviderDispatch).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('returns sent after the provider accepts the delivered email', async () => {
    const beforeProviderDispatch = vi.fn().mockResolvedValue(undefined);
    sendEmail.mockImplementation(async (params) => {
      await params.beforeTransportDispatch?.();
      return { success: true, messageId: 'message-1' };
    });

    const result = await sendDeliveredNotification({
      beforeProviderDispatch,
      merchantId: 'merchant-1',
      featureSettings: { google_place_id: 'place-1' },
      merchant,
      order,
    });

    expect(result).toEqual({
      status: 'sent',
      message: 'Delivered notification sent',
      messageId: 'message-1',
      hasGoogleRating: true,
    });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        clientReference: 'order:order-1:delivered_email',
        to: 'customer@example.com',
      })
    );
    expect(beforeProviderDispatch).toHaveBeenCalledOnce();
  });

  it('returns the provider failure without throwing', async () => {
    sendEmail.mockResolvedValue({
      success: false,
      error: 'provider unavailable',
    });

    const result = await sendDeliveredNotification({
      merchantId: 'merchant-1',
      featureSettings: null,
      merchant,
      order,
    });

    expect(result).toMatchObject({
      status: 'failed',
      error: 'provider unavailable',
    });
  });

  it('embeds canonical category PDP ?review=1&order=<uuid>&rt=<hmac>#reviews links and prefers active primary custom domain', async () => {
    sendEmail.mockResolvedValue({ success: true, messageId: 'message-2' });
    const { deriveOrderReviewToken } = await import(
      './derive-order-review-token'
    );

    const orderUuid = '11111111-1111-4111-8111-111111111111';
    const trackingToken = 'track-token-delivered-123';
    const expectedReviewToken = deriveOrderReviewToken(
      orderUuid,
      trackingToken
    );
    const result = await sendDeliveredNotification({
      merchantId: 'merchant-1',
      featureSettings: null,
      merchant: {
        ...merchant,
        domains: [
          { domain: 'ogabassey.com', is_primary: true, status: 'active' },
        ],
      },
      order: {
        ...order,
        id: orderUuid,
        tracking_token: trackingToken,
        order_items: [
          {
            name: 'iPhone 13',
            quantity: 1,
            product_id: '22222222-2222-4222-8222-222222222222',
            products: {
              id: '22222222-2222-4222-8222-222222222222',
              slug: 'iphone-13',
              category: 'Smartphones',
              categories: { slug: 'smartphones', is_active: true },
            },
          },
          {
            name: 'Uncategorized Accessory',
            quantity: 2,
            product_id: '33333333-3333-4333-8333-333333333333',
            products: {
              id: '33333333-3333-4333-8333-333333333333',
              slug: 'usb-c-cable',
              category: null,
            },
          },
        ],
      },
    });

    expect(result.status).toBe('sent');
    const sentPayload = sendEmail.mock.calls[0]?.[0] as {
      htmlContent: string;
      textContent: string;
    };
    expect(sentPayload.htmlContent).toContain('Rate &amp; Review Product');
    expect(sentPayload.htmlContent).toContain('⭐ Review Your Purchase');
    expect(sentPayload.textContent).toContain(
      `https://ogabassey.com/smartphones/iphone-13?review=1&order=${orderUuid}&rt=${expectedReviewToken}#reviews`
    );
    expect(sentPayload.textContent).toContain(
      `https://ogabassey.com/products/usb-c-cable?review=1&order=${orderUuid}&rt=${expectedReviewToken}#reviews`
    );
  });
});
