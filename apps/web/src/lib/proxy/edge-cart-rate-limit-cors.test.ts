import { NextRequest, NextResponse } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { warmCartCorsCustomDomains } from '@/lib/cart/warm-cart-cors-custom-domains';
import { decorateEdgeCartRateLimitResponse } from './edge-cart-rate-limit-cors';

describe('decorateEdgeCartRateLimitResponse', () => {
  afterEach(() => {
    warmCartCorsCustomDomains.clear();
  });

  it('attaches cookieless CORS headers synchronously for admitted edge and warm custom-domain origins without uncached lookups', () => {
    const coldCustom429 = decorateEdgeCartRateLimitResponse(
      new NextRequest('https://api.usebaci.com/api/storefront/cart', {
        headers: { origin: 'https://cold-unverified.example' },
        method: 'POST',
      }),
      '/api/storefront/cart',
      new NextResponse(null, { status: 429 })
    );
    expect(coldCustom429.headers.get('access-control-allow-origin')).toBeNull();
    expect(coldCustom429.headers.get('vary')).toBe('Origin');

    warmCartCorsCustomDomains.setPositive('ogabassey.com', 'ogabassey');
    const custom429 = decorateEdgeCartRateLimitResponse(
      new NextRequest('https://api.usebaci.com/api/storefront/cart', {
        headers: { origin: 'https://www.ogabassey.com' },
        method: 'POST',
      }),
      '/api/storefront/cart',
      new NextResponse(null, { status: 429 })
    );
    expect(custom429.headers.get('access-control-allow-origin')).toBe(
      'https://www.ogabassey.com'
    );
    expect(custom429.headers.get('access-control-expose-headers')).toContain(
      'Retry-After'
    );

    const nonCors429 = decorateEdgeCartRateLimitResponse(
      new NextRequest('https://api.usebaci.com/api/orders', {
        headers: { origin: 'https://ogabassey.mybaci.store' },
        method: 'POST',
      }),
      '/api/orders',
      new NextResponse(null, { status: 429 })
    );
    expect(nonCors429.headers.get('access-control-allow-origin')).toBeNull();
  });
});
