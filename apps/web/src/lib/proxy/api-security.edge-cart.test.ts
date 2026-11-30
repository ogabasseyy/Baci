import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(),
  createRateLimitResponse: vi.fn(() => new Response(null, { status: 429 })),
}));
vi.mock('@/lib/slug-alias-cache', () => ({ getCurrentSlugForAlias: vi.fn() }));
vi.mock('@/lib/reverse-domain-cache', () => ({
  isRecentlyUnmappedCustomDomain: vi.fn().mockReturnValue(false),
}));
vi.mock('./host', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./host')>();
  return {
    ...actual,
    getSlugForOriginCustomDomain: vi.fn().mockResolvedValue(null),
  };
});

import { getApiSecurityContext, runApiSecurityStage } from './api-security';

describe('API security stage for isolated edge cart origins', () => {
  it.each([
    'https://ogabassey.mybaci.store',
    'https://ogabassey.baci-preview.com',
  ])('admits %s on cookieless /api/storefront/cart/bootstrap', async (origin) => {
    const request = new NextRequest(
      'https://api.usebaci.com/api/storefront/cart/bootstrap',
      {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
        },
      }
    );
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext(
        '/api/storefront/cart/bootstrap',
        'api.usebaci.com',
        'POST'
      )
    );
    expect(response).toBeNull();
  });

  it.each([
    '/api/orders',
    '/api/storefront/cart/handoff/redeem',
    '/api/storefront/cart/account',
    '/api/wallet/transfer',
  ])('still blocks *.mybaci.store on non-CORS route %s', async (pathname) => {
    const request = new NextRequest(`https://api.usebaci.com${pathname}`, {
      method: 'POST',
      headers: {
        origin: 'https://ogabassey.mybaci.store',
        'content-type': 'application/json',
      },
    });
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext(pathname, 'api.usebaci.com', 'POST')
    );
    expect(response?.status).toBe(403);
  });
});
