import { NextRequest, NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { decorateEdgeCartRateLimitResponse } from './edge-cart-rate-limit-cors';

describe('decorateEdgeCartRateLimitResponse', () => {
  it('attaches cookieless CORS headers for admitted edge and mapped custom-domain origins only', async () => {
    const custom429 = await decorateEdgeCartRateLimitResponse(
      new NextRequest('https://api.usebaci.com/api/storefront/cart', {
        headers: { origin: 'https://ogabassey.com' },
        method: 'POST',
      }),
      '/api/storefront/cart',
      new NextResponse(null, { status: 429 }),
      {
        isRecentlyUnmappedCustomDomain: () => false,
        resolveCustomDomainSlug: vi.fn().mockResolvedValue('ogabassey'),
      }
    );
    expect(custom429.headers.get('access-control-allow-origin')).toBe(
      'https://ogabassey.com'
    );
    expect(custom429.headers.get('access-control-expose-headers')).toContain(
      'Retry-After'
    );
    expect(custom429.headers.get('vary')).toBe('Origin');

    const nonCors429 = await decorateEdgeCartRateLimitResponse(
      new NextRequest('https://api.usebaci.com/api/orders', {
        headers: { origin: 'https://ogabassey.mybaci.store' },
        method: 'POST',
      }),
      '/api/orders',
      new NextResponse(null, { status: 429 }),
      {
        isRecentlyUnmappedCustomDomain: () => false,
        resolveCustomDomainSlug: vi.fn().mockResolvedValue(null),
      }
    );
    expect(nonCors429.headers.get('access-control-allow-origin')).toBeNull();
  });
});
