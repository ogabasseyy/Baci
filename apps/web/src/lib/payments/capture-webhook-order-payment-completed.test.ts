import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureServerCheckoutPaymentCompleted: vi.fn(),
}));

vi.mock('@/lib/posthog/capture-server-checkout-payment-completed', () => ({
  captureServerCheckoutPaymentCompleted: (...args: unknown[]) =>
    mocks.captureServerCheckoutPaymentCompleted(...args),
}));

import {
  captureChatOrderPaymentCompleted,
  captureCreditDirectWebhookPaymentCompleted,
  captureJuicywayWebhookPaymentCompleted,
  captureKlumpWebhookPaymentCompleted,
  captureSyncOrderPaymentCompleted,
} from './capture-webhook-order-payment-completed';

describe('capture-webhook-order-payment-completed mappers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.captureServerCheckoutPaymentCompleted.mockResolvedValue(true);
  });

  it('forwards cancelled_at, ad_tracking, and timestamps on Credit Direct mapper', async () => {
    await captureCreditDirectWebhookPaymentCompleted({
      order: {
        ad_tracking: { posthog_distinct_id: 'ph-cd-1' },
        cancelled_at: '2026-12-16T08:02:00.000Z',
        created_at: '2026-12-16T08:00:00.000Z',
        id: 'order-cd-1',
        merchant_id: 'merchant-1',
        total: 50000,
        updated_at: '2026-12-16T08:03:00.000Z',
      },
      paidAt: '2026-12-16T08:05:00.000Z',
      paymentStatus: 'bnpl_approved',
      reference: 'txn-cd-1',
    });

    expect(mocks.captureServerCheckoutPaymentCompleted).toHaveBeenCalledWith(
      expect.objectContaining({
        adTracking: { posthog_distinct_id: 'ph-cd-1' },
        cancelledAt: '2026-12-16T08:02:00.000Z',
        createdAt: '2026-12-16T08:00:00.000Z',
        gateway: 'credit_direct',
        paidAt: '2026-12-16T08:05:00.000Z',
        paymentStatus: 'bnpl_approved',
        updatedAt: '2026-12-16T08:03:00.000Z',
      })
    );
  });

  it('uses fallback currency/merchant on Klump and itemCount on Juicyway', async () => {
    await captureKlumpWebhookPaymentCompleted({
      fallbackCurrency: 'USD',
      fallbackMerchantId: 'merchant-fallback',
      order: {
        ad_tracking: { posthog_distinct_id: 'ph-klump-1' },
        id: 'order-klump-1',
        total: 250,
        updated_at: '2026-12-16T08:10:00.000Z',
      },
      reference: 'klump-ref-1',
    });
    expect(mocks.captureServerCheckoutPaymentCompleted).toHaveBeenCalledWith(
      expect.objectContaining({
        adTracking: { posthog_distinct_id: 'ph-klump-1' },
        currency: 'USD',
        gateway: 'klump',
        merchantId: 'merchant-fallback',
        paidAt: '2026-12-16T08:10:00.000Z',
      })
    );

    await captureJuicywayWebhookPaymentCompleted({
      order: {
        id: 'order-jw-1',
        merchant_id: 'merchant-2',
        order_items: [{ quantity: 2 }, { quantity: 1 }],
        payment_status: 'paid',
        total: 9000,
        updated_at: '2026-12-16T08:11:00.000Z',
      },
      reference: 'jw-ref-1',
    });
    expect(
      mocks.captureServerCheckoutPaymentCompleted
    ).toHaveBeenLastCalledWith(
      expect.objectContaining({
        gateway: 'juicyway',
        itemCount: 3,
        paidAt: '2026-12-16T08:11:00.000Z',
      })
    );
  });

  it('forwards chatOrder.created_at and quiz/sync order timestamps and cancelled_at', async () => {
    await captureChatOrderPaymentCompleted({
      chatOrder: {
        created_at: '2026-12-16T08:15:00.000Z',
        customer_id: 'cust-1',
        items: [{ quantity: 2 }],
        merchant_id: 'merchant-3',
      },
      gateway: 'korapay',
      newOrderId: 'order-chat-1',
      orderNumber: 'ORD-CHAT-1',
      reference: 'CHAT-1',
      total: 12000,
    });
    expect(mocks.captureServerCheckoutPaymentCompleted).toHaveBeenCalledWith(
      expect.objectContaining({
        createdAt: '2026-12-16T08:15:00.000Z',
        itemCount: 2,
        paidAt: undefined,
      })
    );

    await captureSyncOrderPaymentCompleted({
      authUserId: 'auth-user-quiz-1',
      items: [{ quantity: 4 }],
      order: {
        ad_tracking: { posthog_distinct_id: 'ph-quiz-1' },
        cancelled_at: null,
        created_at: '2026-12-16T08:20:00.000Z',
        id: 'order-quiz-1',
        merchant_id: 'merchant-4',
        order_number: 'ORD-QUIZ-1',
        shipping_status: 'processing',
        total: 0,
        updated_at: '2026-12-16T08:21:00.000Z',
      },
      paymentMethod: 'quiz_voucher',
      source: 'mobile_app',
    });
    expect(
      mocks.captureServerCheckoutPaymentCompleted
    ).toHaveBeenLastCalledWith(
      expect.objectContaining({
        adTracking: { posthog_distinct_id: 'ph-quiz-1' },
        authUserId: 'auth-user-quiz-1',
        cancelledAt: undefined,
        createdAt: '2026-12-16T08:20:00.000Z',
        itemCount: 4,
        merchantId: 'merchant-4',
        paidAt: '2026-12-16T08:21:00.000Z',
        paymentMethod: 'quiz_voucher',
        source: 'mobile_app',
        updatedAt: '2026-12-16T08:21:00.000Z',
      })
    );
  });
});
