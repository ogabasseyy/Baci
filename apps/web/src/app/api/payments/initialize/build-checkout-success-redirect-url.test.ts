import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { buildCheckoutSuccessRedirectUrl } from './build-checkout-success-redirect-url';

describe('buildCheckoutSuccessRedirectUrl', () => {
  it('preserves a merchant custom domain origin so provider return keeps PostHog identity and cookies', () => {
    const request = new NextRequest(
      'https://ogabassey.com/api/payments/initialize',
      {
        headers: {
          host: 'ogabassey.com',
          referer: 'https://ogabassey.com/checkout',
          'x-forwarded-proto': 'https',
        },
        method: 'POST',
      }
    );

    expect(
      buildCheckoutSuccessRedirectUrl({
        merchantSlug: 'ogabassey',
        protocol: 'https',
        reference: 'BAC-CARD123456',
        request,
        rootDomain: 'usebaci.com',
      })
    ).toBe('https://ogabassey.com/checkout/success?reference=BAC-CARD123456');
  });

  it('preserves a merchant subdomain origin without adding a slug prefix', () => {
    const request = new NextRequest(
      'https://ogabassey.usebaci.com/api/payments/initialize',
      {
        headers: {
          host: 'ogabassey.usebaci.com',
          referer: 'https://ogabassey.usebaci.com/checkout',
          'x-forwarded-proto': 'https',
        },
        method: 'POST',
      }
    );

    expect(
      buildCheckoutSuccessRedirectUrl({
        merchantSlug: 'ogabassey',
        protocol: 'https',
        reference: 'BAC-SUB123456',
        request,
        rootDomain: 'usebaci.com',
      })
    ).toBe(
      'https://ogabassey.usebaci.com/checkout/success?reference=BAC-SUB123456'
    );
  });

  it('adds the merchant slug prefix for path-routed root-domain web checkouts', () => {
    const request = new NextRequest(
      'https://usebaci.com/api/payments/initialize',
      {
        headers: {
          host: 'usebaci.com',
          referer: 'https://usebaci.com/ogabassey/checkout',
          'x-forwarded-proto': 'https',
        },
        method: 'POST',
      }
    );

    expect(
      buildCheckoutSuccessRedirectUrl({
        merchantSlug: 'ogabassey',
        protocol: 'https',
        reference: 'BAC-ROOT123456',
        request,
        rootDomain: 'usebaci.com',
      })
    ).toBe(
      'https://usebaci.com/ogabassey/checkout/success?reference=BAC-ROOT123456'
    );
  });

  it('keeps the merchant subdomain callback for native mobile requests on api.usebaci.com', () => {
    const request = new NextRequest(
      'https://api.usebaci.com/api/payments/initialize',
      {
        headers: {
          host: 'api.usebaci.com',
          'x-forwarded-proto': 'https',
        },
        method: 'POST',
      }
    );

    expect(
      buildCheckoutSuccessRedirectUrl({
        merchantSlug: 'ogabassey',
        protocol: 'https',
        reference: 'BAC-MOB123456',
        request,
        rootDomain: 'usebaci.com',
      })
    ).toBe(
      'https://ogabassey.usebaci.com/checkout/success?reference=BAC-MOB123456'
    );
  });
});
