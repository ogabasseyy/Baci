import { describe, expect, it, vi } from 'vitest';
import { resolvePendingCheckoutOrder, buildPendingCheckoutFingerprint } from './pending-checkout-order';

const checkout = {
  merchantId: 'merchant-1',
  customerEmail: 'qa@example.com',
  customerName: 'Checkout QA',
  customerPhone: '+2348034096325',
  deliveryMethod: 'door',
  shippingFee: 3518,
  shippingProvider: 'GIGL',
  selectedQuoteId: 'before-paystack',
  shippingAddress: {
    address: '2 Olaide Tomori Street',
    city: 'Ikeja',
    state: 'Lagos',
  },
  items: [
    { product_id: 'product-1', name: 'Phone', quantity: 1, price: 185600 },
  ],
  useWalletCredit: false,
  walletAmountUsed: 0,
};

describe('payment abandonment fingerprint', () => {
  it('reuses checkout identity when shipping refresh returns a new quote UUID at the same price', () => {
    expect(
      buildPendingCheckoutFingerprint({
        ...checkout,
        selectedQuoteId: 'after-paystack',
      })
    ).toBe(buildPendingCheckoutFingerprint(checkout));
  });

  describe('bugfix: merchant-rate identity omitted from fingerprints', () => {
    it('keeps distinct merchant door rates distinct even at the same fee and null provider', () => {
      const merchantCheckout = {
        ...checkout,
        shippingProvider: null as string | null,
        shippingFee: 1500,
      };

      expect(
        buildPendingCheckoutFingerprint({
          ...merchantCheckout,
          selectedQuoteId: 'mrate_9f1b2c3d-0000-4000-8000-000000000001',
        })
      ).not.toBe(
        buildPendingCheckoutFingerprint({
          ...merchantCheckout,
          selectedQuoteId: 'mrate_9f1b2c3d-0000-4000-8000-000000000002',
        })
      );
    });
  });

  it.each([
    { shippingFee: 2201 },
    { shippingProvider: 'Topship' },
    {
      shippingAddress: {
        address: 'Another street',
        city: 'Ikeja',
        state: 'Lagos',
      },
    },
    { items: [{ ...checkout.items[0], quantity: 2 }] },
    { discountCode: 'SAVE' },
    { giftWrappingCost: 10000 },
  ])('keeps actual checkout changes distinct: %o', (change) => {
    expect(
      buildPendingCheckoutFingerprint({ ...checkout, ...change })
    ).not.toBe(buildPendingCheckoutFingerprint(checkout));
  });

  describe('bugfix: gift wrapping omitted from fingerprints', () => {
    it('keeps gift-wrapped and unwrapped checkouts distinct at the same cart total otherwise', () => {
      expect(
        buildPendingCheckoutFingerprint({
          ...checkout,
          giftWrappingCost: 10000,
        })
      ).not.toBe(buildPendingCheckoutFingerprint({ ...checkout, giftWrappingCost: 0 }));
    });
  });
});

describe('bugfix: offer identity omitted from fingerprints', () => {
  it('keeps same-priced offer swaps distinct so the pending order is not reused', async () => {
    const original = buildPendingCheckoutFingerprint({
      ...checkout,
      items: [{ ...checkout.items[0], offer_id: 'offer-aaa' }],
    });
    const changed = buildPendingCheckoutFingerprint({
      ...checkout,
      items: [{ ...checkout.items[0], offer_id: 'offer-bbb' }],
    });
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await resolvePendingCheckoutOrder({
      pendingOrder: { orderId: 'old-order', trackingToken: 'token', merchantId: checkout.merchantId, customerEmail: checkout.customerEmail, customerPhone: checkout.customerPhone, checkoutFingerprint: original, amountDueToGateway: 185600, createdAt: '2026-09-07T12:00:00Z' },
      merchantId: checkout.merchantId, customerEmail: checkout.customerEmail, checkoutFingerprint: changed, paymentMethod: 'card', shippingProvider: 'GIGL', fetchImpl,
    });
    expect(changed).not.toBe(original);
    expect(result).toEqual({ reusableOrder: null, clearStoredOrder: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('variant changes invalidate a pending checkout', () => {
  it.each([
    { variantId: 'variant-black', variantAttributes: { color: 'blue' } },
    { variantId: 'variant-blue', variantAttributes: { color: 'black' } },
  ])('prevents reuse after variant changes: %j', async (changedVariant) => {
    const original = buildPendingCheckoutFingerprint({ ...checkout, items: [{ ...checkout.items[0], variantId: 'variant-blue', variantAttributes: { color: 'blue' } }] });
    const changed = buildPendingCheckoutFingerprint({ ...checkout, items: [{ ...checkout.items[0], ...changedVariant }] });
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await resolvePendingCheckoutOrder({
      pendingOrder: { orderId: 'old-order', trackingToken: 'token', merchantId: checkout.merchantId, customerEmail: checkout.customerEmail, customerPhone: checkout.customerPhone, checkoutFingerprint: original, amountDueToGateway: 185600, createdAt: '2026-09-07T12:00:00Z' },
      merchantId: checkout.merchantId, customerEmail: checkout.customerEmail, checkoutFingerprint: changed, paymentMethod: 'card', shippingProvider: 'GIGL', fetchImpl,
    });
    expect(changed).not.toBe(original);
    expect(result).toEqual({ reusableOrder: null, clearStoredOrder: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('proforma invoice due-date preset invalidates a pending checkout', () => {
  it('creates a distinct fingerprint and clears pending order reuse when invoiceDueDays changes', async () => {
    const fourteenDays = buildPendingCheckoutFingerprint({
      ...checkout,
      invoiceDueDays: 14,
    });
    const threeDays = buildPendingCheckoutFingerprint({
      ...checkout,
      invoiceDueDays: 3,
    });
    const fetchImpl = vi.fn<typeof fetch>();
    const result = await resolvePendingCheckoutOrder({
      pendingOrder: {
        orderId: 'old-invoice-order',
        trackingToken: 'token',
        merchantId: checkout.merchantId,
        customerEmail: checkout.customerEmail,
        customerPhone: checkout.customerPhone,
        checkoutFingerprint: fourteenDays,
        amountDueToGateway: 185600,
        createdAt: '2026-12-06T12:00:00Z',
      },
      merchantId: checkout.merchantId,
      customerEmail: checkout.customerEmail,
      checkoutFingerprint: threeDays,
      paymentMethod: 'invoice',
      shippingProvider: 'GIGL',
      fetchImpl,
    });
    expect(threeDays).not.toBe(fourteenDays);
    expect(result).toEqual({ reusableOrder: null, clearStoredOrder: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
