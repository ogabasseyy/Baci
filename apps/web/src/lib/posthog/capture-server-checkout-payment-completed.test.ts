import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deterministicEventUuid } from '@/lib/posthog/deterministic-event-uuid';

const mocks = vi.hoisted(() => ({
  captureServerEvent: vi.fn(),
}));

vi.mock('@/lib/posthog/server', () => ({
  captureServerEvent: (...args: unknown[]) => mocks.captureServerEvent(...args),
}));

import {
  type CaptureServerCheckoutPaymentCompletedInput,
  captureServerCheckoutPaymentCompleted,
  isEligibleServerPaymentCompletedOrder,
} from './capture-server-checkout-payment-completed';

function makeOrder(
  overrides: Partial<CaptureServerCheckoutPaymentCompletedInput> = {}
): CaptureServerCheckoutPaymentCompletedInput {
  return {
    adTracking: { posthog_distinct_id: 'ph-checkout-anon-1' },
    authUserId: 'auth-user-1',
    cancelledAt: null,
    createdAt: '2026-12-16T08:00:00.000Z',
    currency: 'ngn',
    customerId: 'cust-123',
    externalSource: null,
    gateway: 'paystack',
    importJobId: null,
    itemCount: 2,
    merchantId: 'merchant-1',
    orderId: 'order-123',
    orderNumber: 'ORD-123',
    paidAt: '2026-12-16T08:05:00.000Z',
    paymentMethod: 'paystack',
    paymentStatus: 'paid',
    recordedByUserId: null,
    reference: 'ref-123',
    shippingStatus: 'processing',
    source: 'online_store',
    total: 55000,
    updatedAt: '2026-12-16T08:05:01.000Z',
    ...overrides,
  };
}

describe('captureServerCheckoutPaymentCompleted', () => {
  beforeEach(() => {
    mocks.captureServerEvent.mockReset().mockResolvedValue(true);
  });

  it('emits canonical payment_completed with deterministic uuid, timestamp, $insert_id, and ad_tracking distinctId', async () => {
    const result = await captureServerCheckoutPaymentCompleted(makeOrder());

    expect(result).toBe(true);
    expect(mocks.captureServerEvent).toHaveBeenCalledTimes(1);
    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      {
        $insert_id: 'payment_completed:order-123',
        app_surface: 'web',
        capture_source: 'server',
        verified_payment_status: 'paid',
        channel: 'web',
        checkout_flow: 'storefront',
        currency: 'NGN',
        event_version: 1,
        item_count: 2,
        merchant_id: 'merchant-1',
        order_id: 'order-123',
        order_number: 'ORD-123',
        payment_intent: 'pay_now',
        payment_method: 'paystack',
        payment_status: 'paid',
        reference: 'ref-123',
        source: 'web_checkout',
        total: 55000,
        value: 55000,
      },
      'ph-checkout-anon-1',
      deterministicEventUuid('payment_completed:order-123'),
      new Date('2026-12-16T08:05:00.000Z')
    );
  });

  it('uses authUserId when adTracking distinct ID is absent and rejects invalid/PII distinct IDs', async () => {
    await captureServerCheckoutPaymentCompleted(
      makeOrder({ adTracking: { posthog_distinct_id: 'ada@example.com' } })
    );
    expect(mocks.captureServerEvent).toHaveBeenLastCalledWith(
      'payment_completed',
      expect.any(Object),
      'auth-user-1',
      deterministicEventUuid('payment_completed:order-123'),
      new Date('2026-12-16T08:05:00.000Z')
    );
  });

  it('never uses customers.id as distinctId and falls back to order:<orderId>', async () => {
    await captureServerCheckoutPaymentCompleted(
      makeOrder({
        adTracking: null,
        authUserId: null,
        customerId: 'cust-never-identified',
      })
    );

    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        order_id: 'order-123',
        payment_status: 'paid',
      }),
      'order:order-123',
      deterministicEventUuid('payment_completed:order-123'),
      new Date('2026-12-16T08:05:00.000Z')
    );
  });

  it('emits normalized payment_status paid when BNPL order reaches bnpl_approved', async () => {
    await captureServerCheckoutPaymentCompleted(
      makeOrder({
        gateway: undefined,
        paymentMethod: 'credit_direct',
        paymentStatus: 'bnpl_approved',
        shippingStatus: 'pending',
      })
    );

    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        payment_intent: 'installments',
        payment_method: 'credit_direct',
        verified_payment_status: 'bnpl_approved',
        payment_status: 'paid',
      }),
      'ph-checkout-anon-1',
      deterministicEventUuid('payment_completed:order-123'),
      new Date('2026-12-16T08:05:00.000Z')
    );
  });

  it('preserves mobile_app channel and sets app_surface mobile-storefront with capture_source server', async () => {
    await captureServerCheckoutPaymentCompleted(
      makeOrder({
        paymentMethod: 'bank_transfer',
        source: 'mobile_app',
      })
    );

    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        app_surface: 'mobile-storefront',
        capture_source: 'server',
        channel: 'mobile_app',
        payment_intent: 'pay_now',
        payment_method: 'bank_transfer',
        source: 'mobile_app',
      }),
      'ph-checkout-anon-1',
      deterministicEventUuid('payment_completed:order-123'),
      expect.any(Date)
    );
  });

  it('prefers the gateway name when orders.payment_method is a generic card placeholder', async () => {
    await captureServerCheckoutPaymentCompleted(
      makeOrder({
        gateway: 'korapay',
        paymentMethod: 'card',
      })
    );

    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        payment_intent: 'pay_now',
        payment_method: 'korapay',
      }),
      'ph-checkout-anon-1',
      deterministicEventUuid('payment_completed:order-123'),
      expect.any(Date)
    );
  });

  it('falls back cleanly to updatedAt / createdAt when gateway paidAt is absent or invalid', async () => {
    await captureServerCheckoutPaymentCompleted(
      makeOrder({
        paidAt: 'not-a-date',
        updatedAt: '2026-12-16T08:05:01.000Z',
      })
    );

    expect(mocks.captureServerEvent).toHaveBeenCalledWith(
      'payment_completed',
      expect.any(Object),
      'ph-checkout-anon-1',
      deterministicEventUuid('payment_completed:order-123'),
      new Date('2026-12-16T08:05:01.000Z')
    );
  });

  it.each([
    ['unpaid order', makeOrder({ paymentStatus: 'unpaid' })],
    ['pending order', makeOrder({ paymentStatus: 'pending' })],
    ['bnpl_pending order', makeOrder({ paymentStatus: 'bnpl_pending' })],
    ['failed order', makeOrder({ paymentStatus: 'failed' })],
    ['partially_paid order', makeOrder({ paymentStatus: 'partially_paid' })],
    ['cancelled payment', makeOrder({ paymentStatus: 'cancelled' })],
    ['refunded payment', makeOrder({ paymentStatus: 'refunded' })],
    ['shipping-cancelled order', makeOrder({ shippingStatus: 'cancelled' })],
    ['US shipping-canceled order', makeOrder({ shippingStatus: 'canceled' })],
    [
      'order with cancelled_at timestamp',
      makeOrder({ cancelledAt: '2026-12-16T08:04:00.000Z' }),
    ],
    ['proforma invoice flow', makeOrder({ paymentMethod: 'invoice' })],
    ['POS manual order', makeOrder({ source: 'pos' })],
    ['staff manual order', makeOrder({ source: 'staff_entry' })],
    ['whatsapp social order', makeOrder({ source: 'whatsapp' })],
    ['external integration order', makeOrder({ externalSource: 'jumia' })],
    ['imported order', makeOrder({ importJobId: 'import-1' })],
    ['staff recorded order', makeOrder({ recordedByUserId: 'user-1' })],
  ])('does not emit for %s', async (_label, order) => {
    expect(isEligibleServerPaymentCompletedOrder(order)).toBe(false);
    await expect(captureServerCheckoutPaymentCompleted(order)).resolves.toBe(
      false
    );
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();
  });

  it('never throws if captureServerEvent rejects', async () => {
    mocks.captureServerEvent.mockRejectedValueOnce(new Error('PostHog down'));

    await expect(
      captureServerCheckoutPaymentCompleted(makeOrder())
    ).resolves.toBe(false);
  });
});
