import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const DIGEST = 'a'.repeat(64);
const MERCHANT_ID = '11111111-1111-4111-8111-111111111111';

async function bundleDispatchHarness(): Promise<string> {
  const result = await build({
    stdin: {
      contents: `
        import dispatchWorker from './worker.ts';
        const realFetch = globalThis.fetch;
        globalThis.fetch = async (input, init) => {
          const req = new Request(input, init);
          const u = new URL(req.url);
          if (u.hostname === 'orbit-gadgets.usebaci.com') {
            if (u.pathname === '/blog/origin-down') throw new Error('DNS timeout');
            return Response.json(
              {
                proxiedUrl: req.url,
                method: req.method,
                bodyText: req.method === 'POST' ? await req.text() : null,
                cookie: req.headers.get('cookie'),
                auth: req.headers.get('authorization'),
                proxyToken: req.headers.get('x-baci-edge-proxy-token'),
                edgeVisitorIp: req.headers.get('x-baci-edge-visitor-ip'),
              },
              {
                status: 200,
                headers: {
                  'content-security-policy': "default-src *",
                  'set-cookie': 'origin=1',
                },
              }
            );
          }
          return realFetch(req);
        };
        export default {
          async fetch(request, env, ctx) {
            if (new URL(request.url).pathname === '/__test_seed_r2') {
              await env.RELEASE_ASSETS.put(
                'releases/${MERCHANT_ID}/${DIGEST}/assets/client.js',
                'console.log("hydrated");',
                { httpMetadata: { contentType: 'application/javascript' } }
              );
              return new Response('seeded', { status: 200 });
            }
            const fakeNamespace = {
              get(scriptName, _opts, dispatchOpts) {
                return {
                  async fetch(workerReq) {
                    const u = new URL(workerReq.url);
                    if (u.pathname === '/missing-category/missing-item') {
                      return new Response('<h1>404 Not Found</h1>', {
                        status: 404,
                        headers: {
                          'content-type': 'text/html; charset=utf-8',
                          'set-cookie': 'attempt=1',
                        },
                      });
                    }
                    return new Response(
                      JSON.stringify({
                        scriptName,
                        outbound: dispatchOpts?.outbound,
                        cookieHeader: workerReq.headers.get('cookie'),
                      }),
                      {
                        status: 200,
                        headers: {
                          'content-type': 'application/json; charset=utf-8',
                          'content-security-policy': "default-src * 'unsafe-eval'",
                          'set-cookie': 'leak=1',
                          'service-worker-allowed': '/',
                        },
                      }
                    );
                  },
                };
              },
            };
            return dispatchWorker.fetch(
              request,
              {
                ...env,
                STOREFRONT_PROD: fakeNamespace,
                STOREFRONT_PREVIEW: fakeNamespace,
              },
              ctx
            );
          },
        };
      `,
      resolveDir: here,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2023',
    write: false,
  });
  return result.outputFiles[0]?.text ?? '';
}

describe('baci-storefront-dispatch workerd runtime (Miniflare)', () => {
  it('enforces SW tombstone, R2 assets, 7-day Clear-Site-Data 307 redirects, Cookie stripping, True-404, and CSP overwrite', async () => {
    const recentSwitch = new Date(Date.now() - 3_600_000).toISOString();
    const tenantManifest = JSON.stringify({
      'orbit-gadgets': {
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        scriptName: 'storefront_orbit_prod',
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug'],
        cspAllowlist: {
          scriptOrigins: ['https://www.googletagmanager.com'],
        },
        edgeSwitchedAt: recentSwitch,
      },
    });

    const mf = new Miniflare({
      modules: [
        {
          type: 'ESModule',
          path: 'worker.mjs',
          contents: await bundleDispatchHarness(),
        },
      ],
      compatibilityDate: '2026-07-29',
      r2Buckets: ['RELEASE_ASSETS'],
      bindings: {
        BACI_ORIGIN_URL: 'https://usebaci.com',
        BACI_PLATFORM_ROOT_DOMAIN: 'usebaci.com',
        BACI_ISOLATED_STORE_DOMAIN: 'mybaci.store',
        BACI_PREVIEW_DOMAIN: 'baci-preview.com',
        SUPABASE_URL: 'https://placeholder.supabase.co',
        EDGE_PROXY_SHARED_SECRET: 's'.repeat(32),
        TENANT_MANIFEST_JSON: tenantManifest,
      },
    });

    try {
      const seedRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/__test_seed_r2'
      );
      expect(seedRes.status).toBe(200);
      // Row 1: Service Worker tombstone
      const swRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/sw.js'
      );
      expect(swRes.status).toBe(200);
      expect(swRes.headers.get('cache-control')).toBe('no-store');
      expect(await swRes.text()).toContain('self.registration.unregister()');
      // Row 2: Digest-addressed R2 static asset is immutable; digestless alias revalidates
      const assetRes = await mf.dispatchFetch(
        `https://orbit-gadgets.mybaci.store/_baci/assets/${DIGEST}/client.js`
      );
      expect(assetRes.status).toBe(200);
      expect(assetRes.headers.get('cache-control')).toBe(
        'public, max-age=31536000, immutable'
      );
      expect(await assetRes.text()).toBe('console.log("hydrated");');
      const aliasAssetRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/_baci/assets/client.js'
      );
      expect(aliasAssetRes.status).toBe(200);
      expect(aliasAssetRes.headers.get('cache-control')).toBe(
        'public, max-age=0, must-revalidate'
      );
      // Row 4: /checkout -> 307 to <slug>.usebaci.com + 7-day Clear-Site-Data
      const checkoutRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/checkout?step=shipping',
        { redirect: 'manual' }
      );
      expect(checkoutRes.status).toBe(307);
      expect(checkoutRes.headers.get('location')).toBe(
        'https://orbit-gadgets.usebaci.com/checkout?step=shipping'
      );
      expect(checkoutRes.headers.get('clear-site-data')).toBe(
        '"storage", "executionContexts"'
      );

      // Row 5: Unclaimed /cart -> 307 to <slug>.usebaci.com/cart
      const cartRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/cart',
        { redirect: 'manual' }
      );
      expect(cartRes.status).toBe(307);
      expect(cartRes.headers.get('location')).toBe(
        'https://orbit-gadgets.usebaci.com/cart'
      );

      // Row 8: User Worker receives outbound { merchantId, merchantSlug }, stripped Cookie, overwritten CSP, deleted Set-Cookie
      const homeRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/',
        { headers: { cookie: 'sb-auth-token=secret' } }
      );
      expect(homeRes.status).toBe(200);
      expect(homeRes.headers.get('set-cookie')).toBeNull();
      expect(homeRes.headers.get('service-worker-allowed')).toBeNull();
      expect(homeRes.headers.get('content-security-policy')).toContain(
        "default-src 'none'"
      );
      expect(homeRes.headers.get('content-security-policy')).toContain(
        'https://www.googletagmanager.com'
      );
      const payload = (await homeRes.json()) as {
        outbound: { merchantId: string; merchantSlug: string };
        cookieHeader: string | null;
      };
      expect(payload.outbound).toEqual({
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
      });
      expect(payload.cookieHeader).toBeNull();

      // Row 8 True-404: 404 status preserved + CSP overwritten + Set-Cookie stripped
      const notFoundRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/missing-category/missing-item'
      );
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.headers.get('set-cookie')).toBeNull();
      expect(notFoundRes.headers.get('content-security-policy')).toContain(
        "worker-src 'none'"
      );

      // Preview host (*.baci-preview.com) sets X-Robots-Tag: noindex, nofollow and blocks /checkout
      const prevRes = await mf.dispatchFetch(
        'https://orbit-gadgets.baci-preview.com/'
      );
      expect(prevRes.status).toBe(200);
      expect(prevRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      const prevCheckout = await mf.dispatchFetch(
        'https://orbit-gadgets.baci-preview.com/checkout'
      );
      expect(prevCheckout.status).toBe(404);
      // Unknown tenant host fails closed with 404 (no manifest default fallback)
      const unknownTenant = await mf.dispatchFetch(
        'https://unlisted-tenant.mybaci.store/'
      );
      expect(unknownTenant.status).toBe(404);
      // Row 7 proxy-origin routes to https://<slug>.usebaci.com, strips Cookie/Authorization, and overwrites CSP
      const blogRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/blog/iphone-17',
        {
          headers: {
            cookie: 'session=secret',
            authorization: 'Bearer caller-token',
            'cf-connecting-ip': '203.0.113.42',
            'x-baci-edge-visitor-ip': '198.51.100.99',
          },
        }
      );
      expect(blogRes.status).toBe(200);
      expect(blogRes.headers.get('set-cookie')).toBeNull();
      expect(blogRes.headers.get('content-security-policy')).toContain(
        "default-src 'none'"
      );
      expect(await blogRes.json()).toEqual({
        proxiedUrl: 'https://orbit-gadgets.usebaci.com/blog/iphone-17',
        method: 'GET',
        bodyText: null,
        cookie: null,
        auth: null,
        proxyToken: 's'.repeat(32),
        edgeVisitorIp: '203.0.113.42',
      });
      // Row 6 POST proxy-origin forwards bounded body cleanly in workerd without duplex error
      const formRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/api/forms/submit',
        { method: 'POST', body: JSON.stringify({ email: 'a@b.com' }) }
      );
      expect(formRes.status).toBe(200);
      expect(((await formRes.json()) as { bodyText: string }).bodyText).toBe(
        '{"email":"a@b.com"}'
      );
      const downRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/blog/origin-down'
      );
      expect(downRes.status).toBe(502);
      expect(downRes.headers.get('content-security-policy')).toContain(
        "default-src 'none'"
      );
    } finally {
      await mf.dispose();
    }
  });
});
