import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkRateLimit } from '@/lib/rate-limit';

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(),
  createRateLimitResponse: vi.fn(() => new Response(null, { status: 429 })),
}));
vi.mock('@/lib/slug-alias-cache', () => ({ getCurrentSlugForAlias: vi.fn() }));
vi.mock('@/lib/reverse-domain-cache', () => ({
  isRecentlyUnmappedCustomDomain: vi.fn().mockReturnValue(false),
}));
vi.mock('./host', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('./host');
  return {
    ...actual,
    getSlugForOriginCustomDomain: vi.fn().mockResolvedValue(null),
  };
});

import { getApiSecurityContext, runApiSecurityStage } from './api-security';

describe('API security stage for isolated edge cart origins', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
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

  it('routes OPTIONS CORS preflights on edge cart routes to the dedicated preflight bucket instead of bootstrap mutation quota', async () => {
    const preflight = new NextRequest(
      'https://api.usebaci.com/api/storefront/cart/bootstrap',
      {
        method: 'OPTIONS',
        headers: {
          'access-control-request-method': 'POST',
          origin: 'https://ogabassey.mybaci.store',
        },
      }
    );
    const response = await runApiSecurityStage(
      preflight,
      getApiSecurityContext(
        '/api/storefront/cart/bootstrap',
        'api.usebaci.com',
        'OPTIONS'
      )
    );
    expect(response).toBeNull();
    expect(checkRateLimit).toHaveBeenCalledWith(
      preflight,
      '/api/storefront/cart/preflight'
    );
  });

  it('does not exempt cross-origin Bearer cp1.* requests from the proxy origin gate on non-CORS cart endpoints', async () => {
    for (const pathname of [
      '/api/storefront/cart/handoff/redeem',
      '/api/storefront/cart/checkout',
      '/api/storefront/cart/account',
      '/api/storefront/cart/realtime',
    ]) {
      const blocked = await runApiSecurityStage(
        new NextRequest(`https://api.usebaci.com${pathname}`, {
          method: 'POST',
          headers: {
            authorization: 'Bearer cp1.payload.signature',
            'content-type': 'application/json',
            origin: 'https://ogabassey.mybaci.store',
          },
        }),
        getApiSecurityContext(pathname, 'api.usebaci.com', 'POST')
      );
      expect(blocked?.status).toBe(403);
    }

    const allowedCorsCommand = await runApiSecurityStage(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/commands', {
        method: 'POST',
        headers: {
          authorization: 'Bearer cp1.payload.signature',
          'content-type': 'application/json',
          origin: 'https://ogabassey.mybaci.store',
        },
      }),
      getApiSecurityContext(
        '/api/storefront/cart/commands',
        'api.usebaci.com',
        'POST'
      )
    );
    expect(allowedCorsCommand).toBeNull();
  });
});
