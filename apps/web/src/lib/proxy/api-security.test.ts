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
  const actual = await importOriginal<HostModule>();
  return {
    ...actual,
    getSlugForOriginCustomDomain: vi.fn().mockResolvedValue(null),
  };
});

import {
  getApiSecurityContext,
  guardConfirmedApiRewrite,
  runApiSecurityStage,
} from './api-security';

type HostModule = typeof import('./host');

describe('API security stage', () => {
  it('validates a confirmed target missed by the early classifier before rewriting', async () => {
    const path = '/shipping/api/storefront/pay-on-delivery/eligibility';
    const request = new NextRequest(`https://usebaci.com${path}`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
    });
    const denied = await guardConfirmedApiRewrite(
      request,
      path,
      'usebaci.com',
      '/api/storefront/pay-on-delivery/eligibility'
    );
    expect(denied?.status).toBe(415);
  });

  it('blocks foreign browser origins for sessionless search assistance', async () => {
    const request = new NextRequest('https://usebaci.com/api/search/assist', {
      method: 'POST',
      headers: {
        origin: 'https://foreign.example',
        'content-type': 'application/json',
      },
    });
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext('/api/search/assist', 'usebaci.com', 'POST')
    );
    expect(response?.status).toBe(403);
  });
  it.each([
    undefined,
    'https://usebaci.com',
  ])('allows native or same-origin public assistance: %s', async (origin) => {
    const request = new NextRequest('https://usebaci.com/api/search/assist', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(origin ? { origin } : {}),
      },
    });
    expect(
      await runApiSecurityStage(
        request,
        getApiSecurityContext('/api/search/assist', 'usebaci.com', 'POST')
      )
    ).toBeNull();
  });

  it('maps legacy analytics POST and alias API paths to their guarded route', () => {
    expect(
      getApiSecurityContext('/analytics/conversion', 'usebaci.com', 'POST')
        .apiRateLimitPathname
    ).toBe('/api/analytics/conversion');
    expect(
      getApiSecurityContext('/old-shop/api/orders', 'usebaci.com', 'GET')
        .apiRateLimitPathname
    ).toBe('/api/orders');
  });

  it('enforces the submissions budget before the route handles the write', async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      limit: 20,
      remaining: 0,
      resetTime: Date.now(),
    });
    const request = new NextRequest(
      'https://ogabassey.com/api/search/submissions',
      {
        method: 'POST',
        headers: {
          origin: 'https://ogabassey.com',
          'content-type': 'application/json',
        },
      }
    );
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext('/api/search/submissions', 'ogabassey.com', 'POST')
    );
    expect(checkRateLimit).toHaveBeenCalledWith(
      request,
      '/api/search/submissions'
    );
    expect(response?.status).toBe(429);
  });

  it('buckets alias-shaped intake paths by their normalized endpoint', async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    const request = new NextRequest(
      'https://usebaci.com/old-slug/api/storefront/product-requests',
      {
        method: 'POST',
        headers: {
          origin: 'https://usebaci.com',
          'content-type': 'application/json',
        },
      }
    );
    // A retired alias must receive the endpoint 10/hour budget, not the
    // generic 50/min default the raw path would select.
    await runApiSecurityStage(
      request,
      getApiSecurityContext(
        '/old-slug/api/storefront/product-requests',
        'usebaci.com',
        'POST'
      )
    );
    expect(checkRateLimit).toHaveBeenCalledWith(
      request,
      '/api/storefront/product-requests'
    );
  });

  it('blocks unsafe cross-origin mutations before a route handles them', async () => {
    const request = new NextRequest('https://usebaci.com/api/orders', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
    });
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext('/api/orders', 'usebaci.com', 'POST')
    );
    expect(response?.status).toBe(403);
    await expect(response?.json()).resolves.toEqual({
      error: 'Cross-origin request blocked',
    });
  });

  it('rejects repeat forged origins without consuming the caller rate budget', async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    const { isRecentlyUnmappedCustomDomain } = await import(
      '@/lib/reverse-domain-cache'
    );
    vi.mocked(checkRateLimit).mockClear();
    vi.mocked(isRecentlyUnmappedCustomDomain).mockReturnValue(true);
    try {
      const request = new NextRequest(
        'https://usebaci.com/api/storefront/product-requests',
        {
          method: 'POST',
          headers: {
            origin: 'https://evil.example',
            'content-type': 'application/json',
          },
        }
      );
      const response = await runApiSecurityStage(
        request,
        getApiSecurityContext(
          '/api/storefront/product-requests',
          'usebaci.com',
          'POST'
        )
      );
      expect(response?.status).toBe(403);
      // Ten cross-origin form POSTs from a malicious page must not burn
      // the visitor IP's 10/hour intake bucket and 429 genuine requests.
      expect(checkRateLimit).not.toHaveBeenCalled();
    } finally {
      vi.mocked(isRecentlyUnmappedCustomDomain).mockReturnValue(false);
    }
  });

  it('still rate-limits a cold forged origin before the async lookup', async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    vi.mocked(checkRateLimit).mockClear();
    const request = new NextRequest(
      'https://usebaci.com/api/storefront/product-requests',
      {
        method: 'POST',
        headers: {
          origin: 'https://evil.example',
          'content-type': 'application/json',
        },
      }
    );
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext(
        '/api/storefront/product-requests',
        'usebaci.com',
        'POST'
      )
    );
    // The first sighting of an evil origin consumes one token, then the
    // async miss populates the negative and repeats reject for free.
    expect(response?.status).toBe(403);
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
  });

  it('does not exempt cross-origin mutations with spoofed x-supabase-auth-token or mobile User-Agent headers', async () => {
    const request = new NextRequest('https://usebaci.com/api/orders', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/json',
        'x-supabase-auth-token': 'forged-token',
        'user-agent': 'BaciStorefront/1.0 Expo/52.0',
      },
    });
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext('/api/orders', 'usebaci.com', 'POST')
    );
    expect(response?.status).toBe(403);
    await expect(response?.json()).resolves.toEqual({
      error: 'Cross-origin request blocked',
    });
  });

  it('still rate-limits requests carrying spoofed Authorization, x-supabase-auth-token, or mobile User-Agent headers', async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      limit: 50,
      remaining: 0,
      resetTime: Date.now(),
    });
    const request = new NextRequest('https://usebaci.com/api/orders', {
      method: 'POST',
      headers: {
        authorization: 'Bearer fake-token',
        'x-supabase-auth-token': 'forged-token',
        'user-agent': 'BaciStorefront/1.0 Expo/52.0',
        'content-type': 'application/json',
      },
    });
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext('/api/orders', 'usebaci.com', 'POST')
    );
    expect(checkRateLimit).toHaveBeenCalledWith(request, '/api/orders');
    expect(response?.status).toBe(429);
  });

  it('exempts Authorization Bearer requests from the cross-origin CSRF check while still rate-limiting', async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    vi.mocked(checkRateLimit).mockClear();
    const request = new NextRequest('https://usebaci.com/api/orders', {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        authorization: 'Bearer mobile-or-api-token',
        'content-type': 'application/json',
      },
    });
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext('/api/orders', 'usebaci.com', 'POST')
    );
    expect(checkRateLimit).toHaveBeenCalledWith(request, '/api/orders');
    expect(response).toBeNull();
  });

  it('preserves checkRateLimit on query-variant public GET requests', async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    vi.mocked(checkRateLimit).mockClear();
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: true,
      limit: 60,
      remaining: 59,
      resetTime: Date.now() + 60_000,
    });

    const request = new NextRequest(
      'https://usebaci.com/api/storefront/products?q=iphone&page=2',
      { method: 'GET' }
    );
    const response = await runApiSecurityStage(
      request,
      getApiSecurityContext('/api/storefront/products', 'usebaci.com', 'GET')
    );

    expect(response).toBeNull();
    expect(checkRateLimit).toHaveBeenCalledWith(
      request,
      '/api/storefront/products'
    );
  });

  it('allows server-to-server MCP POST without Origin under /api/mcp bucket and enforces 429 when exhausted', async () => {
    const { checkRateLimit, createRateLimitResponse } = await import(
      '@/lib/rate-limit'
    );
    vi.mocked(checkRateLimit).mockClear();
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: true,
      limit: 60,
      remaining: 59,
      resetTime: Date.now() + 60_000,
    });

    const allowedRequest = new NextRequest('https://ogabassey.com/api/mcp', {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    const allowedResponse = await runApiSecurityStage(
      allowedRequest,
      getApiSecurityContext('/api/mcp', 'ogabassey.com', 'POST')
    );
    expect(allowedResponse).toBeNull();
    expect(checkRateLimit).toHaveBeenCalledWith(allowedRequest, '/api/mcp');

    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      limit: 60,
      remaining: 0,
      resetTime: Date.now() + 60_000,
    });
    const blockedRequest = new NextRequest('https://ogabassey.com/api/mcp', {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'initialize' }),
    });
    const blockedResponse = await runApiSecurityStage(
      blockedRequest,
      getApiSecurityContext('/api/mcp', 'ogabassey.com', 'POST')
    );
    expect(blockedResponse?.status).toBe(429);
    expect(createRateLimitResponse).toHaveBeenCalledWith(
      60,
      0,
      expect.any(Number)
    );
  });
});
