import { describe, expect, it } from 'vitest';
import {
  buildCheckoutFunnelProperties,
  CHECKOUT_FUNNEL_EVENTS,
  getCheckoutPaymentIntent,
  isCancelledOrRefundedOrderState,
  isExcludedStorefrontOrderSource,
  isProformaInvoicePaymentMethod,
  isVerifiedSettlementPaymentStatus,
  resolveFinalizedCheckoutPaymentMethod,
} from './checkout-funnel-analytics';

describe('checkout funnel analytics contract', () => {
  it('maps the invoice choice to the proforma-invoice intent', () => {
    expect(getCheckoutPaymentIntent('invoice')).toBe('proforma_invoice');
    expect(getCheckoutPaymentIntent('card')).toBe('pay_now');
    expect(getCheckoutPaymentIntent('paystack')).toBe('pay_now');
    expect(getCheckoutPaymentIntent('uba_redvault')).toBe('pay_now');
    expect(getCheckoutPaymentIntent('oxygen')).toBe('installments');
    expect(getCheckoutPaymentIntent('credpal')).toBe('installments');
    expect(getCheckoutPaymentIntent(' credit_direct ')).toBe('installments');
    expect(getCheckoutPaymentIntent('unknown_method')).toBeUndefined();
  });

  it('recognizes verified settlement payment statuses and excluded sources', () => {
    expect(isVerifiedSettlementPaymentStatus('paid')).toBe(true);
    expect(isVerifiedSettlementPaymentStatus(' bnpl_approved ')).toBe(true);
    expect(isVerifiedSettlementPaymentStatus('pending')).toBe(false);
    expect(isVerifiedSettlementPaymentStatus('unpaid')).toBe(false);
    expect(isVerifiedSettlementPaymentStatus('failed')).toBe(false);

    expect(isProformaInvoicePaymentMethod('invoice')).toBe(true);
    expect(isProformaInvoicePaymentMethod(' INVOICE ')).toBe(true);
    expect(isProformaInvoicePaymentMethod('paystack')).toBe(false);

    expect(isExcludedStorefrontOrderSource({ source: 'online_store' })).toBe(
      false
    );
    expect(isExcludedStorefrontOrderSource({ source: 'physical' })).toBe(true);
    expect(isExcludedStorefrontOrderSource({ externalSource: 'jumia' })).toBe(
      true
    );
    expect(isExcludedStorefrontOrderSource({ importJobId: 'job-1' })).toBe(
      true
    );
    expect(
      isExcludedStorefrontOrderSource({ recordedByUserId: 'staff-1' })
    ).toBe(true);

    expect(
      isCancelledOrRefundedOrderState({ shippingStatus: 'canceled' })
    ).toBe(true);
    expect(
      isCancelledOrRefundedOrderState({ cancelledAt: '2026-12-01T00:00:00Z' })
    ).toBe(true);
    expect(
      isCancelledOrRefundedOrderState({
        paymentStatus: 'paid',
        shippingStatus: 'processing',
      })
    ).toBe(false);
  });

  it.each([
    ['wallet'],
    ['store_credit'],
    ['savings'],
    ['quiz_voucher'],
  ])('maps the fully credited settlement method %s to pay_now', (method) => {
    expect(getCheckoutPaymentIntent(method)).toBe('pay_now');
  });

  it.each([
    ['wallet'],
    ['store_credit'],
    ['savings'],
    ['quiz_voucher'],
  ])('lets server coverage %s override the selected gateway', (coverage) => {
    expect(resolveFinalizedCheckoutPaymentMethod(coverage, 'paystack')).toBe(
      coverage
    );
  });

  it.each([
    ['card'],
    ['paystack'],
    [''],
    ['unknown_method'],
  ])('keeps the selected gateway when the server value %s is not coverage', (serverMethod) => {
    expect(
      resolveFinalizedCheckoutPaymentMethod(serverMethod, 'paystack')
    ).toBe('paystack');
  });

  it('keeps the event names and shared properties stable across clients', () => {
    expect(CHECKOUT_FUNNEL_EVENTS).toMatchObject({
      checkoutStarted: 'checkout_started',
      orderCreated: 'order_created',
      invoiceGenerated: 'invoice_generated',
      paymentCompleted: 'payment_completed',
    });

    expect(
      buildCheckoutFunnelProperties({
        channel: 'web',
        orderId: 'order-1',
        paymentIntent: 'proforma_invoice',
        paymentMethod: 'invoice',
        paymentStatus: 'unpaid',
        source: 'web_checkout',
        total: 120_000,
      })
    ).toEqual({
      channel: 'web',
      checkout_flow: 'storefront',
      currency: 'NGN',
      event_version: 1,
      order_id: 'order-1',
      payment_intent: 'proforma_invoice',
      payment_method: 'invoice',
      payment_status: 'unpaid',
      source: 'web_checkout',
      total: 120_000,
      value: 120_000,
    });
  });

  it('preserves a non-NGN checkout currency', () => {
    expect(
      buildCheckoutFunnelProperties({
        channel: 'web',
        currency: 'KES',
        source: 'web_checkout',
        total: 42_000,
      }).currency
    ).toBe('KES');
  });

  it('validates non-PII PostHog distinct IDs and rejects emails or oversized strings', async () => {
    const {
      extractPostHogDistinctIdFromAdTracking,
      normalizePostHogDistinctId,
    } = await import('./checkout-funnel-analytics');

    expect(
      normalizePostHogDistinctId(' 019c1e5b-7c45-7000-8000-abcdef123456 ')
    ).toBe('019c1e5b-7c45-7000-8000-abcdef123456');
    expect(normalizePostHogDistinctId('order:ord-1')).toBe('order:ord-1');
    expect(normalizePostHogDistinctId('ada@example.com')).toBeUndefined();
    expect(normalizePostHogDistinctId('bad value with spaces')).toBeUndefined();
    expect(normalizePostHogDistinctId('x'.repeat(129))).toBeUndefined();
    expect(
      extractPostHogDistinctIdFromAdTracking({
        posthog_distinct_id: 'ph-anon-123',
      })
    ).toBe('ph-anon-123');
    expect(
      extractPostHogDistinctIdFromAdTracking({
        posthog_distinct_id: 'ada@example.com',
      })
    ).toBeUndefined();
  });
});
