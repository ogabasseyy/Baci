import { describe, expect, it } from '@jest/globals';
import {
  areBNPLCheckoutUrlsEquivalent,
  buildBNPLCheckoutUrl,
  getBNPLDebugUrlDetails,
  parseBNPLParams,
} from './bnpl-checkout.helpers';

describe('getBNPLDebugUrlDetails', () => {
  it('returns structured URL details for popup diagnostics', () => {
    expect(
      getBNPLDebugUrlDetails(
        'https://checkout.paystack.com/pay/abc?reference=ref_123#step'
      )
    ).toEqual({
      hasHash: true,
      hasSearch: true,
      hostname: 'checkout.paystack.com',
      origin: 'https://checkout.paystack.com',
      parsed: true,
      pathname: '/pay/abc',
      protocol: 'https:',
      rawUrl: 'https://checkout.paystack.com/pay/abc?reference=ref_123#step',
      searchKeys: ['reference'],
    });
  });

  it('returns empty diagnostics for missing popup URLs', () => {
    expect(getBNPLDebugUrlDetails()).toEqual({
      parsed: false,
      rawUrl: '',
      reason: 'empty',
    });
    expect(getBNPLDebugUrlDetails('')).toEqual({
      parsed: false,
      rawUrl: '',
      reason: 'empty',
    });
  });

  it('returns invalid diagnostics for malformed popup URLs', () => {
    expect(getBNPLDebugUrlDetails('not a url')).toEqual({
      parsed: false,
      rawUrl: 'not a url',
      reason: 'invalid-url',
    });
  });
});

describe('buildBNPLCheckoutUrl', () => {
  it('preserves the validated amount for non-Klump BNPL checkout URLs', () => {
    const params = parseBNPLParams({
      amount: '386284.93',
      customerEmail: 'test@example.com',
      customerName: 'Test Customer',
      customerPhone: '+2348012345678',
      gateway: 'credit_direct',
      merchantSlug: 'ogabassey',
      orderId: 'order-123',
      trackingToken: 'track-123',
    });

    const url = new URL(
      buildBNPLCheckoutUrl({
        apiBaseUrl: 'https://usebaci.com',
        params,
      })
    );

    expect(url.pathname).toBe('/ogabassey/checkout/bnpl');
    expect(url.searchParams.get('gateway')).toBe('credit_direct');
    expect(url.searchParams.get('orderId')).toBe('order-123');
    expect(url.searchParams.get('amount')).toBe('386284.93');
  });
});

describe('areBNPLCheckoutUrlsEquivalent', () => {
  it('returns true for equivalent platform and custom domain URLs', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123&amount=250000';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-123&amount=250000';
    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(true);
  });

  it('ignores volatile parameters like _rsc and _nocache', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123&_rsc=abc123';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-123&_nocache=1234567';
    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(true);
  });

  it('does not require duplicated merchant slug query params across domain redirects', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123&token=track-123';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&merchant_slug=ogabassey&orderId=order-123&token=track-123';

    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(true);
  });

  it('does not treat a different merchant context as the current checkout document', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&merchant_slug=other-store&orderId=order-123&token=track-123';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&merchant_slug=ogabassey&orderId=order-123&token=track-123';

    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(false);
  });

  it('ignores launch-only params that may be omitted across domain redirects', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-123&amount=250000&email=customer%40example.com&token=track-123';
    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(true);
  });

  it('returns false if an outcome parameter is present', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123&error=cancelled';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-123';
    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(false);
  });

  it('returns false when orderId is missing from one checkout URL', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct';

    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(false);
  });

  it('returns false when checkout orderId values differ', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-456';

    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(false);
  });

  it('returns false when gateway is missing from one checkout URL', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?orderId=order-123';

    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(false);
  });

  it('returns false when checkout gateway values differ', () => {
    const urlA =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=klump&orderId=order-123';

    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(false);
  });

  it('returns false if pathnames do not normalize to checkout/bnpl', () => {
    const urlA =
      'https://ogabassey.com/products/gadget?gateway=credit_direct&orderId=order-123';
    const urlB =
      'https://usebaci.com/ogabassey/products/gadget?gateway=credit_direct&orderId=order-123';
    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(false);
  });

  it('does not treat another merchant BNPL path as the current merchant document', () => {
    const urlA =
      'https://usebaci.com/other-merchant/checkout/bnpl?gateway=credit_direct&orderId=order-123';
    const urlB =
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-123';

    expect(areBNPLCheckoutUrlsEquivalent(urlA, urlB, 'ogabassey')).toBe(false);
  });

  it('returns false for invalid URL formats', () => {
    expect(
      areBNPLCheckoutUrlsEquivalent('not-a-url', 'https://usebaci.com')
    ).toBe(false);
  });
});
