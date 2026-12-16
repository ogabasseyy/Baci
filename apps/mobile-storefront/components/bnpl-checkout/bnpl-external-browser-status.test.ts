import { describe, expect, it } from '@jest/globals';
import {
  BNPL_ORDER_CANCELLED_MESSAGE,
  BNPL_UNTRUSTED_POPUP_MESSAGE,
} from './bnpl-checkout.helpers';
import {
  buildExternalBrowserCheckoutUrl,
  buildExternalOrderStatusUrl,
  canOfferExternalBrowserFallback,
  isEligibleExternalBrowserTrigger,
  resolveExternalOrderStatus,
} from './bnpl-external-browser-status';

describe('bnpl-external-browser-status', () => {
  it('builds /api/storefront/orders/[id] URL with token and/or email so inventory proof runs for bnpl_approved', () => {
    expect(
      buildExternalOrderStatusUrl({
        apiBaseUrl: 'https://usebaci.com/',
        customerEmail: 'ada@example.com',
        merchantSlug: 'ogabassey',
        orderId: 'order-1',
        trackingToken: 'tok-123',
      })
    ).toBe(
      'https://usebaci.com/api/storefront/orders/order-1?merchant_slug=ogabassey&token=tok-123&email=ada%40example.com'
    );

    expect(
      buildExternalOrderStatusUrl({
        apiBaseUrl: 'https://usebaci.com/',
        merchantSlug: 'ogabassey',
        orderId: 'order-1',
        trackingToken: 'tok-123',
      })
    ).toBe(
      'https://usebaci.com/api/storefront/orders/order-1?merchant_slug=ogabassey&token=tok-123'
    );

    expect(
      buildExternalOrderStatusUrl({
        apiBaseUrl: 'https://usebaci.com',
        customerEmail: 'ada@example.com',
        merchantSlug: 'ogabassey',
        orderId: 'order-1',
      })
    ).toBe(
      'https://usebaci.com/api/storefront/orders/order-1?merchant_slug=ogabassey&email=ada%40example.com'
    );

    expect(
      buildExternalOrderStatusUrl({
        apiBaseUrl: 'https://usebaci.com',
        orderId: 'order-1',
      })
    ).toBeNull();
  });

  it('classifies confirmed, cancelled, pending, and mismatched order payloads cleanly', () => {
    expect(
      resolveExternalOrderStatus({
        body: {
          order: {
            id: 'order-1',
            payment_status: 'bnpl_approved',
            shipping_status: 'processing',
            inventory_confirmed: true,
            total: 250000,
          },
        },
        orderId: 'order-1',
      })
    ).toEqual({ kind: 'confirmed', resolvedValue: 250000 });

    expect(
      resolveExternalOrderStatus({
        body: {
          id: 'order-1',
          payment_status: 'refunded',
          inventory_confirmed: false,
        },
        orderId: 'order-1',
      })
    ).toEqual({ kind: 'cancelled' });

    expect(
      resolveExternalOrderStatus({
        body: {
          order: {
            id: 'order-other',
            payment_status: 'paid',
            inventory_confirmed: true,
          },
        },
        orderId: 'order-1',
      })
    ).toEqual({ kind: 'pending' });

    expect(
      resolveExternalOrderStatus({
        body: {
          order: {
            id: 'order-1',
            payment_status: 'paid',
            inventory_confirmed: false,
          },
        },
        orderId: 'order-1',
      })
    ).toEqual({ kind: 'pending' });
  });

  it('restricts Continue in Browser fallback to valid non-cancelled Credit Direct sessions', () => {
    expect(
      canOfferExternalBrowserFallback({
        bnplUrl: 'https://ogabassey.com/checkout/bnpl?orderId=1',
        errorMessage: 'Failed to load payment page',
        gateway: 'credit_direct',
        isValid: true,
      })
    ).toBe(true);

    expect(
      canOfferExternalBrowserFallback({
        bnplUrl: 'https://ogabassey.com/checkout/bnpl?orderId=1',
        errorMessage: BNPL_ORDER_CANCELLED_MESSAGE,
        gateway: 'credit_direct',
        isValid: true,
      })
    ).toBe(false);

    expect(
      canOfferExternalBrowserFallback({
        bnplUrl: 'https://ogabassey.com/checkout/bnpl?orderId=1',
        errorMessage: BNPL_UNTRUSTED_POPUP_MESSAGE,
        gateway: 'credit_direct',
        isValid: true,
      })
    ).toBe(false);

    expect(
      canOfferExternalBrowserFallback({
        bnplUrl: 'https://ogabassey.com/checkout/bnpl?orderId=1',
        errorMessage: 'Failed',
        gateway: 'klump',
        isValid: true,
      })
    ).toBe(false);
  });

  it('requires exact gateway and orderId for WebView message triggers while allowing native button taps', () => {
    const base = {
      bnplUrl: 'https://ogabassey.com/checkout/bnpl?orderId=order-1',
      gateway: 'credit_direct',
      orderId: 'order-1',
    };

    expect(isEligibleExternalBrowserTrigger(base)).toBe(true);
    expect(
      isEligibleExternalBrowserTrigger({
        ...base,
        messageInput: { gateway: 'credit_direct', orderId: 'order-1' },
      })
    ).toBe(true);
    expect(
      isEligibleExternalBrowserTrigger({
        ...base,
        messageInput: {},
      })
    ).toBe(false);
    expect(
      isEligibleExternalBrowserTrigger({
        ...base,
        messageInput: { gateway: 'credit_direct' },
      })
    ).toBe(false);
    expect(
      isEligibleExternalBrowserTrigger({
        ...base,
        messageInput: { orderId: 'order-1' },
      })
    ).toBe(false);
  });

  it('adds attribution=native when building the external browser handoff URL', () => {
    expect(
      buildExternalBrowserCheckoutUrl(
        'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1'
      )
    ).toBe(
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1&attribution=native'
    );
  });
});
