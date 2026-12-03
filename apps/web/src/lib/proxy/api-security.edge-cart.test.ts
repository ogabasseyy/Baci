import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkRateLimit } from '@/lib/rate-limit';

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(),
  createRateLimitResponse: vi.fn(
    () => new NextResponse(JSON.stringify({ retryAfter: 60 }), { status: 429 })
  ),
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
import { getSlugForOriginCustomDomain } from './host';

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

  it('attaches cookieless CORS and Vary headers to middleware 429 responses for admitted edge-cart origins only', async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: false,
      limit: 100,
      remaining: 0,
      resetTime: Date.now() + 60_000,
    });

    const admitted429 = await runApiSecurityStage(
      new NextRequest('https://api.usebaci.com/api/storefront/cart', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://ogabassey.mybaci.store',
        },
      }),
      getApiSecurityContext('/api/storefront/cart', 'api.usebaci.com', 'POST')
    );
    expect(admitted429?.status).toBe(429);
    expect(admitted429?.headers.get('access-control-allow-origin')).toBe(
      'https://ogabassey.mybaci.store'
    );
    expect(admitted429?.headers.get('access-control-expose-headers')).toContain(
      'Retry-After'
    );
    expect(admitted429?.headers.get('vary')).toBe('Origin');
    expect(
      admitted429?.headers.get('access-control-allow-credentials')
    ).toBeNull();

    const evil429 = await runApiSecurityStage(
      new NextRequest('https://api.usebaci.com/api/storefront/cart', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://evil.invalid',
        },
      }),
      getApiSecurityContext('/api/storefront/cart', 'api.usebaci.com', 'POST')
    );
    expect(evil429?.status).toBe(429);
    expect(evil429?.headers.get('access-control-allow-origin')).toBeNull();
    expect(evil429?.headers.get('vary')).toBe('Origin');
    expect(getSlugForOriginCustomDomain).not.toHaveBeenCalled();
  });

  it('preserves cookieless CORS headers on middleware 413 and 415 validation errors for admitted edge-cart origins only', async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      allowed: true,
      limit: 100,
      remaining: 99,
      resetTime: Date.now() + 60_000,
    });

    const tooLarge413 = await runApiSecurityStage(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/commands', {
        method: 'POST',
        headers: {
          'content-length': String(3 * 1024 * 1024),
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
    expect(tooLarge413?.status).toBe(413);
    expect(tooLarge413?.headers.get('access-control-allow-origin')).toBe(
      'https://ogabassey.mybaci.store'
    );

    const unsupported415 = await runApiSecurityStage(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          origin: 'https://ogabassey.baci-preview.com',
        },
      }),
      getApiSecurityContext(
        '/api/storefront/cart/bootstrap',
        'api.usebaci.com',
        'POST'
      )
    );
    expect(unsupported415?.status).toBe(415);
    expect(unsupported415?.headers.get('access-control-allow-origin')).toBe(
      'https://ogabassey.baci-preview.com'
    );

    const evil415 = await runApiSecurityStage(
      new NextRequest('https://api.usebaci.com/api/storefront/cart/bootstrap', {
        method: 'POST',
        headers: {
          'content-type': 'text/plain',
          origin: 'https://evil.invalid',
        },
      }),
      getApiSecurityContext(
        '/api/storefront/cart/bootstrap',
        'api.usebaci.com',
        'POST'
      )
    );
    expect(evil415?.status).toBe(415);
    expect(evil415?.headers.get('access-control-allow-origin')).toBeNull();
  });
});
