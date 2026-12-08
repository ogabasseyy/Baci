import { createHash } from 'node:crypto';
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

const runProxy = (
  req: Request,
  env: typeof BASE_ENV = BASE_ENV,
  isPreview = false
) =>
  proxyPlatformOriginRequest(
    req,
    new URL(req.url),
    TENANT,
    env,
    "default-src 'none'",
    isPreview
  );

describe('proxyPlatformOriginRequest', () => {
  it('fails closed with 500 when EDGE_PROXY_SHARED_SECRET is short and enforces the 2 MiB origin body cap', async () => {
    const req = new Request('https://orbit.example/blog');
    const missingSecret = await runProxy(req, {
      ...BASE_ENV,
      EDGE_PROXY_SHARED_SECRET: 'short',
    });
    expect(missingSecret.status).toBe(500);

    let capturedUpstreamHeaders: Headers | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (input) => {
      capturedUpstreamHeaders = (input as Request).headers;
      return new Response('{"ok":true}', { status: 200 });
    });
    const mediumFormReq = new Request(
      'https://orbit.example/api/forms/submit',
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'cf-connecting-ip': '203.0.113.77',
          'x-forwarded-for': '1.2.3.4',
          'x-real-ip': '5.6.7.8',
          'true-client-ip': '9.9.9.9',
          forwarded: 'for=1.2.3.4',
          'x-middleware-subrequest': 'src/middleware:src/middleware',
          'x-internal-trust': 'spoofed',
        },
        body: new Uint8Array(300_000),
      }
    );
    expect((await runProxy(mediumFormReq)).status).toBe(200);
    const up = new Headers(capturedUpstreamHeaders ?? undefined);
    expect(up.get('accept')).toBe('application/json');
    expect(up.get('x-baci-edge-visitor-ip')).toBe('203.0.113.77');
    expect(up.get('x-forwarded-for')).toBeNull();
    expect(up.get('x-real-ip')).toBeNull();
    expect(up.get('true-client-ip')).toBeNull();
    expect(up.get('cf-connecting-ip')).toBeNull();
    expect(up.get('forwarded')).toBeNull();
    expect(up.get('x-middleware-subrequest')).toBeNull();
    expect(up.get('x-internal-trust')).toBeNull();

    const bigReq = new Request('https://orbit.example/api/forms/submit', {
      method: 'POST',
      body: new Uint8Array(2 * 1024 * 1024 + 1),
    });
    expect((await runProxy(bigReq)).status).toBe(413);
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
    await runProxy(crossOriginReq);
    expect(seenOriginHeaders[1]).toEqual({
      origin: 'https://evil-store.mybaci.store',
      referer: 'https://evil-store.mybaci.store/',
      cookie: null,
    });

    // Row 6 /api/* responses NEVER retain upstream public/s-maxage Cache-Control, while static /_next/static/* chunks do
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('{"products":[]}', {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'public, s-maxage=60, stale-while-revalidate=300',
          },
        })
      )
      .mockResolvedValueOnce(
        new Response('console.log(1)', {
          status: 200,
          headers: {
            'content-type': 'application/javascript; charset=utf-8',
            'cache-control': 'public, max-age=31536000, immutable',
          },
        })
      );
    const apiSearchReq = new Request(
      `https://orbit-gadgets.mybaci.store/api/storefront/products?q=iphone&merchant_id=${TENANT.merchantId}`
    );
    const apiSearchRes = await runProxy(apiSearchReq);
    expect(apiSearchRes.headers.get('cache-control')).toBe('private, no-store');

    const staticChunkReq = new Request(
      'https://orbit-gadgets.mybaci.store/_next/static/chunks/app.js'
    );
    const staticChunkRes = await runProxy(staticChunkReq);
    expect(staticChunkRes.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable'
    );
  });

  it('serves >2 MiB origin HTML with unsafe-inline CSP as a governed 200 (not 502) while stripping unsafe-inline', async () => {
    const largeHtml = `<!doctype html><html><body><script>self.__next_f=[]</script>${'A'.repeat(2 * 1024 * 1024 + 4096)}</body></html>`;
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(largeHtml, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy':
            "default-src 'self'; script-src 'self' 'unsafe-inline'",
        },
      })
    );
    const req = new Request('https://orbit-gadgets.mybaci.store/blog/huge');
    const res = await runProxy(req);
    expect(res.status).toBe(200);
    const expectedBootstrapHash = `'sha256-${createHash('sha256').update('self.__next_f=[]').digest('base64')}'`;
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain(`script-src 'self' ${expectedBootstrapHash};`);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect((await res.text()).length).toBe(largeHtml.length);

    // >8 MiB HTML streams 200 OK with a cryptographic per-response nonce authorizing early + late Fizz scripts while stripping forged nonces from unrecognized scripts
    const streamHtml = `<!doctype html><html><body><script>self.__next_f=[]</script>${'B'.repeat(8 * 1024 * 1024 + 2048)}<script>$RC("B:9","S:9")</script><script nonce="attacker">evil()</script></body></html>`;
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(streamHtml, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': "script-src 'self' 'unsafe-inline'",
        },
      })
    );
    const streamRes = await runProxy(req, BASE_ENV, true);
    expect(streamRes.status).toBe(200);
    const streamedCsp = streamRes.headers.get('content-security-policy') ?? '';
    const nonceMatch = /script-src 'self' 'nonce-([A-Za-z0-9+/=]{24})';/.exec(
      streamedCsp
    );
    expect(nonceMatch).not.toBeNull();
    expect(streamedCsp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    const streamedBody = await streamRes.text();
    expect(streamedBody).toContain(
      `<script nonce="${nonceMatch?.[1]}">self.__next_f=[]</script>`
    );
    expect(streamedBody).toContain(
      `<script nonce="${nonceMatch?.[1]}">$RC("B:9","S:9")</script>`
    );
    expect(streamedBody).toContain('<script>evil()</script>');

    // Aborted/erroring request body stream returns governed 502 instead of unhandled exception
    const erroringReq = new Request(
      'https://orbit-gadgets.mybaci.store/api/newsletter/subscribe',
      {
        method: 'POST',
        body: new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.error(new Error('client body stream aborted'));
          },
        }),
        duplex: 'half',
      } as RequestInit
    );
    const abortedRes = await runProxy(erroringReq, BASE_ENV, true);
    expect(abortedRes.status).toBe(502);
    expect(abortedRes.headers.get('content-security-policy')).toBe(
      "default-src 'none'"
    );
    expect(abortedRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});
