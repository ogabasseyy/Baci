import { describe, expect, it } from '@jest/globals';
import {
  buildBNPLDocumentSource,
  isBNPLCheckoutExitUrl,
  resolveBNPLDocumentNavigation,
  sanitizeBNPLDocumentUrl,
} from './bnpl-checkout.helpers';

describe('BNPL checkout document navigation', () => {
  it('removes Next.js RSC query params from document URLs', () => {
    const sanitized = sanitizeBNPLDocumentUrl(
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1&_rsc=abc123'
    );

    expect(sanitized).toBe(
      'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1'
    );
  });

  it('builds stable WebView document sources with an HTML accept header', () => {
    expect(
      buildBNPLDocumentSource(
        'https://usebaci.com/ogabassey/checkout/bnpl?gateway=klump&_rsc=abc123'
      )
    ).toEqual({
      headers: {
        Accept:
          'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      uri: 'https://usebaci.com/ogabassey/checkout/bnpl?gateway=klump',
    });
  });

  it('rewrites Next.js RSC requests back to document navigations', () => {
    expect(
      resolveBNPLDocumentNavigation({
        apiBaseUrl: 'https://usebaci.com',
        currentDocumentUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        requestUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1&_rsc=abc123',
      })
    ).toEqual({
      nextUrl:
        'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
      reason: 'rewrite',
      shouldStart: false,
    });
  });

  it('blocks untrusted BNPL top-frame navigations', () => {
    expect(
      resolveBNPLDocumentNavigation({
        apiBaseUrl: 'https://usebaci.com',
        currentDocumentUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        isTopFrame: true,
        requestUrl: 'https://evil.example/checkout',
      })
    ).toEqual({
      nextUrl: 'https://evil.example/checkout',
      reason: 'untrusted',
      shouldStart: false,
    });
  });

  it('allows provider subframe navigations without replacing the document URL', () => {
    expect(
      resolveBNPLDocumentNavigation({
        apiBaseUrl: 'https://usebaci.com',
        currentDocumentUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        isTopFrame: false,
        requestUrl: 'https://connect.mono.co/widget/session-123',
      })
    ).toEqual({
      reason: 'allowed',
      shouldStart: true,
    });
  });

  it('allows provider navigations that are outside the Baci document origin', () => {
    expect(
      resolveBNPLDocumentNavigation({
        apiBaseUrl: 'https://usebaci.com',
        currentDocumentUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        isTopFrame: true,
        requestUrl: 'https://connect.withmono.com/widget/session-123',
      })
    ).toEqual({
      reason: 'allowed',
      shouldStart: true,
    });
    expect(
      resolveBNPLDocumentNavigation({
        apiBaseUrl: 'https://usebaci.com',
        currentDocumentUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        requestUrl: 'https://checkout.creditdirect.ng/bnpl/#/session',
      })
    ).toEqual({
      reason: 'allowed',
      shouldStart: true,
    });
  });

  it('allows custom domain matches when merchantDomain is provided', () => {
    expect(
      resolveBNPLDocumentNavigation({
        apiBaseUrl: 'https://usebaci.com',
        currentDocumentUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        isTopFrame: true,
        requestUrl:
          'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        merchantSlug: 'ogabassey',
        merchantDomain: 'ogabassey.com',
      })
    ).toEqual({
      nextUrl:
        'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-1',
      reason: 'allowed',
      shouldStart: true,
    });
  });

  it('blocks trusted merchant home navigations so cancellation returns to the app', () => {
    expect(
      resolveBNPLDocumentNavigation({
        apiBaseUrl: 'https://usebaci.com',
        currentDocumentUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        isTopFrame: true,
        requestUrl: 'https://ogabassey.com/',
        merchantSlug: 'ogabassey',
        merchantDomain: 'ogabassey.com',
      })
    ).toEqual({
      nextUrl: 'https://ogabassey.com/',
      reason: 'return-to-app',
      shouldStart: false,
    });
  });

  it('blocks custom domain matches when no merchantDomain is provided', () => {
    expect(
      resolveBNPLDocumentNavigation({
        apiBaseUrl: 'https://usebaci.com',
        currentDocumentUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        isTopFrame: true,
        requestUrl:
          'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        merchantSlug: 'ogabassey',
      })
    ).toEqual({
      nextUrl:
        'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-1',
      reason: 'untrusted',
      shouldStart: false,
    });

    expect(
      resolveBNPLDocumentNavigation({
        apiBaseUrl: 'https://usebaci.com',
        currentDocumentUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        isTopFrame: true,
        requestUrl:
          'https://evil.example/checkout/bnpl?gateway=credit_direct&orderId=order-1',
        merchantSlug: 'evil.example',
      })
    ).toEqual({
      nextUrl:
        'https://evil.example/checkout/bnpl?gateway=credit_direct&orderId=order-1',
      reason: 'untrusted',
      shouldStart: false,
    });
  });
});

describe('isBNPLCheckoutExitUrl', () => {
  it('matches trusted merchant URLs that leave the BNPL checkout document', () => {
    expect(
      isBNPLCheckoutExitUrl({
        apiBaseUrl: 'https://usebaci.com',
        merchantDomain: 'ogabassey.com',
        merchantSlug: 'ogabassey',
        url: 'https://ogabassey.com/',
      })
    ).toBe(true);

    expect(
      isBNPLCheckoutExitUrl({
        apiBaseUrl: 'https://usebaci.com',
        merchantSlug: 'ogabassey',
        url: 'https://usebaci.com/ogabassey/cart',
      })
    ).toBe(true);
  });

  it('does not treat checkout or outcome URLs as app exits', () => {
    const input = {
      apiBaseUrl: 'https://usebaci.com',
      merchantDomain: 'ogabassey.com',
      merchantSlug: 'ogabassey',
    };

    expect(
      isBNPLCheckoutExitUrl({
        ...input,
        url: 'https://ogabassey.com/checkout/bnpl?gateway=klump&orderId=order-1',
      })
    ).toBe(false);
    expect(
      isBNPLCheckoutExitUrl({
        ...input,
        url: 'https://ogabassey.com/order-success?reference=BAC-123',
      })
    ).toBe(false);
    expect(
      isBNPLCheckoutExitUrl({
        ...input,
        url: 'https://ogabassey.com/checkout?cancelled=true',
      })
    ).toBe(false);
  });
});
