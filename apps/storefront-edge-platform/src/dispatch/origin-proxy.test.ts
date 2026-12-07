import { afterEach, describe, expect, it, vi } from 'vitest';
import { proxyPlatformOriginRequest } from './origin-proxy';
import type { TenantEdgeDescriptor } from './tenant-routing';

const TENANT: TenantEdgeDescriptor = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  merchantSlug: 'orbit-gadgets',
  mode: 'full-code',
  scriptName: 'sf_orbit_1',
  buildDigest: 'a'.repeat(64),
  claimedRoutes: ['/'],
  edgeSwitchedAtMs: null,
};

const BASE_ENV = {
  BACI_ORIGIN_URL: 'https://usebaci.com',
  BACI_PLATFORM_ROOT_DOMAIN: 'usebaci.com',
  BACI_ISOLATED_STORE_DOMAIN: 'mybaci.store',
  BACI_PREVIEW_DOMAIN: 'baci-preview.com',
  EDGE_PROXY_SHARED_SECRET: 's'.repeat(32),
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('proxyPlatformOriginRequest', () => {
  it('fails closed with 500 when EDGE_PROXY_SHARED_SECRET is short and enforces the 2 MiB origin body cap', async () => {
    const req = new Request('https://orbit.example/blog');
    const missingSecret = await proxyPlatformOriginRequest(
      req,
      new URL(req.url),
      TENANT,
      { ...BASE_ENV, EDGE_PROXY_SHARED_SECRET: 'short' },
      "default-src 'none'",
      false
    );
    expect(missingSecret.status).toBe(500);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('{"ok":true}', { status: 200 })
    );
    const mediumFormReq = new Request(
      'https://orbit.example/api/forms/submit',
      {
        method: 'POST',
        body: new Uint8Array(300_000),
      }
    );
    const mediumAllowed = await proxyPlatformOriginRequest(
      mediumFormReq,
      new URL(mediumFormReq.url),
      TENANT,
      BASE_ENV,
      "default-src 'none'",
      false
    );
    expect(mediumAllowed.status).toBe(200);

    const bigReq = new Request('https://orbit.example/api/forms/submit', {
      method: 'POST',
      body: new Uint8Array(2 * 1024 * 1024 + 1),
    });
    const tooLarge = await proxyPlatformOriginRequest(
      bigReq,
      new URL(bigReq.url),
      TENANT,
      BASE_ENV,
      "default-src 'none'",
      false
    );
    expect(tooLarge.status).toBe(413);
  });

  it('translates same-origin Origin/Referer for cart & CSRF APIs, preserves tenant cart Set-Cookie, and leaves cross-origin Origin untouched', async () => {
    const seenOriginHeaders: Array<{
      origin: string | null;
      referer: string | null;
      cookie: string | null;
    }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const upstreamReq = input as Request;
      seenOriginHeaders.push({
        origin: upstreamReq.headers.get('origin'),
        referer: upstreamReq.headers.get('referer'),
        cookie: upstreamReq.headers.get('cookie'),
      });
      const resHeaders = new Headers({
        'content-type': 'application/json; charset=utf-8',
      });
      resHeaders.append(
        'set-cookie',
        `baci-cart-${TENANT.merchantId}=cp1.payload.sig; Path=/; HttpOnly; SameSite=Lax`
      );
      resHeaders.append(
        'set-cookie',
        '__Host-csrf-token=tok123; Path=/; Secure; SameSite=Lax'
      );
      resHeaders.append(
        'set-cookie',
        'baci-cart-99999999-9999-4999-8999-999999999999=other; Path=/; HttpOnly'
      );
      return new Response('{"ok":true}', { status: 201, headers: resHeaders });
    });

    const sameOriginReq = new Request(
      'https://orbit-gadgets.mybaci.store/api/storefront/cart/bootstrap',
      {
        method: 'POST',
        headers: {
          origin: 'https://orbit-gadgets.mybaci.store',
          referer:
            'https://orbit-gadgets.mybaci.store/products?minPrice=100#top',
          'x-csrf-token': 'tok123',
        },
        body: '{}',
      }
    );
    const sameOriginRes = await proxyPlatformOriginRequest(
      sameOriginReq,
      new URL(sameOriginReq.url),
      TENANT,
      BASE_ENV,
      "default-src 'none'",
      false,
      {
        cookieHeader: `__Host-csrf-token=tok123; baci-cart-${TENANT.merchantId}=cp1.a.b`,
        authorizationHeader: null,
        supabaseAuthTokenHeader: null,
        hasDraftCookie: false,
        hasAuthSession: false,
        hasOriginApiCredential: true,
      }
    );
    expect(sameOriginRes.status).toBe(201);
    expect(sameOriginRes.headers.get('cache-control')).toBe(
      'private, no-store'
    );
    expect(seenOriginHeaders[0]).toEqual({
      origin: 'https://orbit-gadgets.usebaci.com',
      referer: 'https://orbit-gadgets.usebaci.com/products?minPrice=100',
      cookie: `__Host-csrf-token=tok123; baci-cart-${TENANT.merchantId}=cp1.a.b`,
    });
    const setCookies = sameOriginRes.headers.getSetCookie();
    expect(setCookies).toHaveLength(2);
    expect(
      setCookies.some((c) => c.startsWith(`baci-cart-${TENANT.merchantId}=`))
    ).toBe(true);
    expect(setCookies.some((c) => c.startsWith('__Host-csrf-token='))).toBe(
      true
    );

    // Cross-origin attacker Origin is NOT translated to targetUrl.origin so upstream rejects it fail-closed
    const crossOriginReq = new Request(
      'https://orbit-gadgets.mybaci.store/api/storefront/cart/bootstrap',
      {
        method: 'POST',
        headers: {
          origin: 'https://evil-store.mybaci.store',
          referer: 'https://evil-store.mybaci.store/',
        },
        body: '{}',
      }
    );
    await proxyPlatformOriginRequest(
      crossOriginReq,
      new URL(crossOriginReq.url),
      TENANT,
      BASE_ENV,
      "default-src 'none'",
      false
    );
    expect(seenOriginHeaders[1]).toEqual({
      origin: 'https://evil-store.mybaci.store',
      referer: 'https://evil-store.mybaci.store/',
      cookie: null,
    });
  });
});
