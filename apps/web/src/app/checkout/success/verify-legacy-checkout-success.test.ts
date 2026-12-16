import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureCheckoutPaymentCompleted: vi.fn(),
  fetchWithCsrf: vi.fn(),
}));

vi.mock(
  '@/components/storefront/ogabassey/pages/checkout/capture-checkout-payment-completed',
  () => ({
    captureCheckoutPaymentCompleted: (...args: unknown[]) =>
      mocks.captureCheckoutPaymentCompleted(...args),
  })
);
vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => mocks.fetchWithCsrf(...args),
}));

import { verifyAndCaptureLegacyCheckoutSuccess } from './verify-legacy-checkout-success';

describe('verifyAndCaptureLegacyCheckoutSuccess', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('queries /api/storefront/orders/[id] with merchant_slug and token/email and captures verified order', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({
        currency: 'NGN',
        external_source: null,
        id: 'order-123',
        import_job_id: null,
        inventory_confirmed: true,
        order_number: 'ORD-123',
        payment_method: 'credit_direct',
        payment_status: 'bnpl_approved',
        shipping_status: 'pending',
        source: 'online_store',
        total: 42000,
      }),
      ok: true,
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      verifyAndCaptureLegacyCheckoutSuccess({
        email: 'ada@example.com',
        merchantSlug: 'ogabassey',
        orderId: 'order-123',
        trackingToken: 'tok-abc',
      })
    ).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/storefront/orders/order-123?merchant_slug=ogabassey&token=tok-abc',
      { signal: undefined }
    );
    expect(mocks.captureCheckoutPaymentCompleted).toHaveBeenCalledWith({
      currency: 'NGN',
      orderId: 'order-123',
      orderNumber: 'ORD-123',
      paymentMethod: 'credit_direct',
      total: 42000,
    });
  });

  it('excludes manual POS and imported orders returned by /api/storefront/orders/[id]', async () => {
    const excludedRows = [
      { source: 'pos' },
      { external_source: 'jumia', source: 'online_store' },
      { import_job_id: 'job-99', source: 'online_store' },
    ];

    for (const patch of excludedRows) {
      const fetchMock = vi.fn().mockResolvedValue({
        json: async () => ({
          currency: 'NGN',
          id: 'order-excluded-1',
          inventory_confirmed: true,
          order_number: 'ORD-EX-1',
          payment_method: 'paystack',
          payment_status: 'paid',
          shipping_status: 'processing',
          total: 15000,
          ...patch,
        }),
        ok: true,
      });
      vi.stubGlobal('fetch', fetchMock);

      await expect(
        verifyAndCaptureLegacyCheckoutSuccess({
          email: 'buyer@example.com',
          merchantSlug: 'ogabassey',
          orderId: 'order-excluded-1',
        })
      ).resolves.toBe(false);
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/storefront/orders/order-excluded-1?merchant_slug=ogabassey&email=buyer%40example.com',
        { signal: undefined }
      );
    }

    expect(mocks.captureCheckoutPaymentCompleted).not.toHaveBeenCalled();
  });
});
