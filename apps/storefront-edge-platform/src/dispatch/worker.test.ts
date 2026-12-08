import { createHash } from 'node:crypto';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';
import { CANONICAL_DRAFT_PROOF_MATERIAL } from './edge-override-constants';
import {
  EDGE_AUTH_COOKIE_NAME,
  EDGE_DRAFT_COOKIE_NAME,
  signEdgeOverrideProofToken,
} from './edge-override-tokens';
import { deriveExpectedTenantWorkerScriptName } from './tenant-routing';
import {
  bundleDispatchHarness,
  TEST_DIGEST as DIGEST,
  TEST_MERCHANT_ID as MERCHANT_ID,
} from './worker.test-support';

describe('baci-storefront-dispatch workerd runtime (Miniflare)', () => {
  it('enforces SW tombstone, R2 assets, 7-day Clear-Site-Data 307 redirects, Cookie stripping, True-404, and CSP overwrite', async () => {
    const recentSwitch = new Date(Date.now() - 3_600_000).toISOString();
    const previewExpiresAt = new Date(Date.now() + 86_400_000).toISOString();
    const previewPrefix = DIGEST.slice(0, 12);
    const previewHost = `orbit-gadgets--${previewPrefix}.baci-preview.com`;
    const renamedMerchantId = '33333333-3333-4333-8333-333333333333';
    const unpubMerchantId = '44444444-4444-4444-8444-444444444444';
    const orbitScript = await deriveExpectedTenantWorkerScriptName(
      MERCHANT_ID,
      DIGEST
    );
    const renamedScript = await deriveExpectedTenantWorkerScriptName(
      renamedMerchantId,
      DIGEST
    );
    const unpubScript = await deriveExpectedTenantWorkerScriptName(
      unpubMerchantId,
      DIGEST
    );
    const seededDescriptors = {
      'routing/slugs/orbit-gadgets.json': {
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        scriptName: orbitScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug', '/blog/:postSlug'],
        customDomain: 'orbit.example',
        activeDomains: ['orbit.example'],
        cspAllowlist: {
          scriptOrigins: ['https://www.googletagmanager.com'],
        },
        edgeSwitchedAt: recentSwitch,
      },
      'routing/domains/orbit.example.json': {
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        scriptName: orbitScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug', '/blog/:postSlug'],
        customDomain: 'orbit.example',
        requiresSlugPointer: true,
        cspAllowlist: {
          scriptOrigins: ['https://www.googletagmanager.com'],
        },
        edgeSwitchedAt: recentSwitch,
      },
      [`routing/previews/merchants/${MERCHANT_ID}.json`]: {
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        activeDigests: [DIGEST],
      },
      [`routing/previews/hosts/orbit-gadgets--${previewPrefix}.json`]: {
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        scriptName: orbitScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug', '/blog/:postSlug'],
        previewExpiresAt,
        requirePublishedState: true,
      },
      [`routing/previews/hosts/no-expiry--${previewPrefix}.json`]: {
        merchantId: MERCHANT_ID,
        merchantSlug: 'no-expiry',
        scriptName: orbitScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/'],
        requirePublishedState: false,
      },
      'routing/slugs/cross-tenant-script.json': {
        merchantId: MERCHANT_ID,
        merchantSlug: 'cross-tenant-script',
        scriptName: unpubScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/'],
        edgeSwitchedAt: recentSwitch,
      },
      'routing/slugs/disabled-custom.json': {
        merchantId: MERCHANT_ID,
        merchantSlug: 'disabled-custom',
        scriptName: orbitScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug'],
        customDomain: 'disabled.example',
        activeDomains: ['disabled.example'],
        edgeSwitchedAt: null,
      },
      'routing/domains/disabled.example.json': {
        merchantId: MERCHANT_ID,
        merchantSlug: 'disabled-custom',
        scriptName: orbitScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug'],
        customDomain: 'disabled.example',
        edgeSwitchedAt: null,
      },
      'routing/slugs/renamed-old.json': {
        merchantId: renamedMerchantId,
        merchantSlug: 'renamed-old',
        scriptName: renamedScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug'],
        customDomain: 'renamed.example',
        activeDomains: ['renamed.example'],
        edgeSwitchedAt: null,
      },
      'routing/domains/renamed.example.json': {
        merchantId: renamedMerchantId,
        merchantSlug: 'renamed-old',
        scriptName: renamedScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug'],
        customDomain: 'renamed.example',
        edgeSwitchedAt: null,
      },
      'routing/slugs/unpublished-custom.json': {
        merchantId: unpubMerchantId,
        merchantSlug: 'unpublished-custom',
        scriptName: unpubScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug'],
        customDomain: 'unpublished.example',
        activeDomains: ['unpublished.example'],
        edgeSwitchedAt: null,
      },
      'routing/domains/unpublished.example.json': {
        merchantId: unpubMerchantId,
        merchantSlug: 'unpublished-custom',
        scriptName: unpubScript,
        buildDigest: DIGEST,
        claimedRoutes: ['/', '/products/:slug'],
        customDomain: 'unpublished.example',
        edgeSwitchedAt: null,
      },
    };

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
        SUPABASE_ANON_KEY: 'anon-test-key',
        EDGE_PROXY_SHARED_SECRET: 's'.repeat(32),
      },
    });

    try {
      const seedRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/__test_seed_r2',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(seededDescriptors),
        }
      );
      expect(seedRes.status).toBe(200);
      const swRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/sw.js'
      );
      expect(swRes.status).toBe(200);
      expect(swRes.headers.get('cache-control')).toBe('no-store');
      expect(await swRes.text()).toContain('self.registration.unregister()');

      // Retired/missing-descriptor first-party mybaci.store and unpublished mapped custom domains still receive SW unregister tombstones, while unmapped third-party SaaS custom domains return 404
      const retiredIsolatedSw = await mf.dispatchFetch(
        'https://retired-store.mybaci.store/sw.js'
      );
      expect(retiredIsolatedSw.status).toBe(200);
      expect(await retiredIsolatedSw.text()).toContain(
        'self.registration.unregister()'
      );
      const unpublishedCustomSw = await mf.dispatchFetch(
        'https://unpublished.example/sw.js'
      );
      expect(unpublishedCustomSw.status).toBe(200);
      expect(await unpublishedCustomSw.text()).toContain(
        'self.registration.unregister()'
      );
      const unpublishedCustomPage = await mf.dispatchFetch(
        'https://unpublished.example/'
      );
      expect(unpublishedCustomPage.status).toBe(404);
      const unmappedSaasCustomSw = await mf.dispatchFetch(
        'https://unmapped-saas.example/sw.js'
      );
      expect(unmappedSaasCustomSw.status).toBe(404);

      // Non-versioned preview hosts fail closed with 404; versioned preview hosts serve the SW unregister tombstone on /sw.js
      const unversionedPreviewRes = await mf.dispatchFetch(
        'https://orbit-gadgets.baci-preview.com/'
      );
      expect(unversionedPreviewRes.status).toBe(404);
      const previewSwRes = await mf.dispatchFetch(
        `https://${previewHost}/sw.js`
      );
      expect(previewSwRes.status).toBe(200);
      expect(previewSwRes.headers.get('x-robots-tag')).toBe(
        'noindex, nofollow'
      );
      expect(await previewSwRes.text()).toContain(
        'self.registration.unregister()'
      );

      // Percent-encoded reserved commerce segment /%63heckout redirects to canonical /checkout instead of hitting User Worker
      const encodedCheckoutRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/%63heckout?step=pay',
        { redirect: 'manual' }
      );
      expect(encodedCheckoutRes.status).toBe(307);
      expect(encodedCheckoutRes.headers.get('location')).toBe(
        'https://orbit-gadgets.usebaci.com/checkout?step=pay'
      );

      // Proxied HTML documents using upstream 'unsafe-inline' receive a SHA-256 CSP hash ONLY for Next.js RSC bootstrap scripts and never stamp nonces on unrelated inline scripts
      const htmlFallbackRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/blog/html-fallback'
      );
      expect(htmlFallbackRes.status).toBe(200);
      const htmlCsp =
        htmlFallbackRes.headers.get('content-security-policy') ?? '';
      const expectedNextBootstrapHash = `'sha256-${createHash('sha256').update('self.__next_f=[]').digest('base64')}'`;
      const shaMatches = htmlCsp.match(/'sha256-[A-Za-z0-9+/=]+'/g) ?? [];
      expect(shaMatches).toEqual([expectedNextBootstrapHash]);
      expect(htmlCsp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      expect(htmlCsp).not.toContain("'nonce-");
      const htmlBody = await htmlFallbackRes.text();
      expect(htmlBody).toContain('<script>self.__next_f=[]</script>');
      expect(htmlBody).toContain('<script>window.__unrelatedInline=1</script>');
      expect(htmlBody).not.toContain('nonce=');

      // Active custom domain routed to baci-storefront-dispatch executes the tenant User Worker with governed headers
      const activeCustomRes = await mf.dispatchFetch('https://orbit.example/');
      expect(activeCustomRes.status).toBe(200);
      expect(activeCustomRes.headers.get('cache-control')).toBe(
        'private, no-store'
      );
      expect(await activeCustomRes.json()).toMatchObject({
        scriptName: orbitScript,
        outbound: {
          merchantId: MERCHANT_ID,
          merchantSlug: 'orbit-gadgets',
          isPreview: false,
          buildDigest: DIGEST,
        },
      });

      // Descriptor with cross-tenant scriptName is rejected fail-closed with 404 before namespace.get()
      const crossTenantRes = await mf.dispatchFetch(
        'https://cross-tenant-script.mybaci.store/'
      );
      expect(crossTenantRes.status).toBe(404);

      // Origin-rendered /compare product-search API (/api/storefront/products) proxies pinned to tenant.merchantId and blocks cross-tenant merchant_id
      const cmpSearchRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/api/storefront/products?q=iphone&limit=5&compact=false'
      );
      expect(cmpSearchRes.status).toBe(200);
      expect(await cmpSearchRes.json()).toMatchObject({
        proxiedUrl: `https://orbit-gadgets.usebaci.com/api/storefront/products?q=iphone&limit=5&compact=false&merchant_id=${MERCHANT_ID}`,
      });
      const crossSearchRes = await mf.dispatchFetch(
        `https://orbit-gadgets.mybaci.store/api/storefront/products?q=iphone&merchant_id=${unpubMerchantId}`
      );
      expect(crossSearchRes.status).toBe(403);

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

      const checkoutRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/checkout?step=shipping',
        { redirect: 'manual' }
      );
      expect(checkoutRes.status).toBe(307);
      expect(checkoutRes.headers.get('location')).toBe(
        'https://orbit-gadgets.usebaci.com/checkout?step=shipping'
      );
      expect(checkoutRes.headers.get('clear-site-data')).toBe(
        '"cache", "executionContexts"'
      );

      const cartRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/cart',
        { redirect: 'manual' }
      );
      expect(cartRes.status).toBe(307);
      expect(cartRes.headers.get('location')).toBe(
        'https://orbit-gadgets.usebaci.com/cart'
      );

      const homeRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/',
        {
          headers: {
            cookie: 'tracking_session=secret',
            'x-supabase-auth-token': 'opaque-non-jwt-token',
            'proxy-authorization': 'Basic c2VjcmV0',
          },
        }
      );
      expect(homeRes.status).toBe(200);
      expect(homeRes.headers.get('set-cookie')).toBeNull();
      expect(homeRes.headers.get('service-worker-allowed')).toBeNull();
      expect(homeRes.headers.get('clear-site-data')).toBeNull();
      expect(homeRes.headers.get('access-control-allow-origin')).toBeNull();
      expect(
        homeRes.headers.get('access-control-allow-credentials')
      ).toBeNull();
      expect(homeRes.headers.get('strict-transport-security')).toBeNull();
      expect(homeRes.headers.get('content-security-policy')).toContain(
        "default-src 'none'"
      );
      expect(homeRes.headers.get('content-security-policy')).toContain(
        'https://www.googletagmanager.com'
      );
      const payload = (await homeRes.json()) as {
        limits?: {
          cpuMs: number;
          subRequests: number;
        };
        outbound: {
          merchantId: string;
          merchantSlug: string;
          isPreview: boolean;
          buildDigest: string;
        };
        cookieHeader: string | null;
        supabaseAuthHeader: string | null;
        proxyAuthHeader: string | null;
      };
      expect(payload.limits).toEqual({ cpuMs: 50, subRequests: 8 });
      expect(payload.outbound).toEqual({
        merchantId: MERCHANT_ID,
        merchantSlug: 'orbit-gadgets',
        isPreview: false,
        buildDigest: DIGEST,
      });
      expect(payload.cookieHeader).toBeNull();
      expect(payload.supabaseAuthHeader).toBeNull();
      expect(payload.proxyAuthHeader).toBeNull();

      // Unclaimed 2-segment path hits Row 9 terminal 404 directly without invoking the User Worker
      const notFoundRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/missing-category/missing-item'
      );
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.headers.get('set-cookie')).toBeNull();
      expect(notFoundRes.headers.get('content-security-policy')).toBe(
        "default-src 'none'; frame-ancestors 'none'"
      );
      // Claimed /products/:slug 404 from the User Worker receives full governed storefront CSP
      const workerNotFoundRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/products/missing-item'
      );
      expect(workerNotFoundRes.status).toBe(404);
      expect(workerNotFoundRes.headers.get('set-cookie')).toBeNull();
      expect(
        workerNotFoundRes.headers.get('content-security-policy')
      ).toContain("worker-src 'none'");

      const prevRes = await mf.dispatchFetch(`https://${previewHost}/`, {
        headers: {
          'x-supabase-auth-token':
            'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl',
        },
      });
      expect(prevRes.status).toBe(200);
      expect(prevRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(
        ((await prevRes.json()) as { supabaseAuthHeader: string | null })
          .supabaseAuthHeader
      ).toBeNull();
      const prevCheckout = await mf.dispatchFetch(
        `https://${previewHost}/checkout`
      );
      expect(prevCheckout.status).toBe(404);

      const unknownTenant = await mf.dispatchFetch(
        'https://unlisted-tenant.mybaci.store/'
      );
      expect(unknownTenant.status).toBe(404);

      const blogRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/blog/iphone-17',
        {
          headers: {
            cookie: 'session=secret',
            'accept-language': 'fr-FR',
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

      // Dummy draft cookies and unverified Bearer/auth cookies stay on the User Worker (never force origin proxy)
      const dummyDraftHomeRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/',
        {
          headers: {
            cookie: '__prerender_bypass=dummy; other=1',
          },
        }
      );
      expect(dummyDraftHomeRes.status).toBe(200);
      expect(await dummyDraftHomeRes.json()).toMatchObject({
        scriptName: orbitScript,
        cookieHeader: null,
      });
      const dummyBearerRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/products/orbit-pro',
        {
          headers: {
            cookie: 'sb-proj-auth-token=dummy-cookie',
            authorization: 'Bearer aa.aa.aa',
          },
        }
      );
      expect(dummyBearerRes.status).toBe(200);
      expect(await dummyBearerRes.json()).toMatchObject({
        scriptName: orbitScript,
        cookieHeader: null,
      });

      // HMAC-verified draft-mode (on /blog/*) and HMAC-verified auth override tokens proxy to origin with private, no-store
      const proofExpSec = Math.floor(Date.now() / 1000) + 600;
      const draftProof = await signEdgeOverrideProofToken({
        kind: 'draft',
        merchantId: MERCHANT_ID,
        credentialMaterial: CANONICAL_DRAFT_PROOF_MATERIAL,
        sharedSecret: 's'.repeat(32),
        expEpochSec: proofExpSec,
      });
      const draftRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/blog/iphone-17',
        {
          headers: {
            cookie: `__prerender_bypass=draft-tok; ${EDGE_DRAFT_COOKIE_NAME}=${draftProof}; other=1`,
          },
        }
      );
      expect(draftRes.status).toBe(200);
      expect(draftRes.headers.get('cache-control')).toBe('private, no-store');
      expect(await draftRes.json()).toMatchObject({
        proxiedUrl: 'https://orbit-gadgets.usebaci.com/blog/iphone-17',
        cookie: '__prerender_bypass=draft-tok',
      });
      const b64u = (obj: unknown) =>
        Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
      const sampleJwt = `Bearer ${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ sub: '1', exp: proofExpSec })}.c2lnbmF0dXJlMTIz`;
      const authProof = await signEdgeOverrideProofToken({
        kind: 'auth',
        merchantId: MERCHANT_ID,
        credentialMaterial: 'sb-proj-auth-token=jwt-tok',
        sharedSecret: 's'.repeat(32),
        expEpochSec: proofExpSec,
      });
      const authShopperRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/products/orbit-pro',
        {
          headers: {
            cookie: `sb-proj-auth-token=jwt-tok; ${EDGE_AUTH_COOKIE_NAME}=${authProof}; tracking=1`,
            authorization: sampleJwt,
          },
        }
      );
      expect(authShopperRes.headers.get('cache-control')).toBe(
        'private, no-store'
      );
      expect(await authShopperRes.json()).toMatchObject({
        proxiedUrl: 'https://orbit-gadgets.usebaci.com/products/orbit-pro',
        cookie: 'sb-proj-auth-token=jwt-tok',
        auth: null,
      });
      const rscFlightRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/products/orbit-pro',
        { headers: { rsc: '1' } }
      );
      expect(await rscFlightRes.json()).toMatchObject({
        proxiedUrl: 'https://orbit-gadgets.usebaci.com/products/orbit-pro',
      });
      const disabledCustomRes = await mf.dispatchFetch(
        'https://disabled.example/products/x',
        { redirect: 'manual' }
      );
      expect(disabledCustomRes.status).toBe(200);
      expect(
        ((await disabledCustomRes.json()) as { proxiedUrl: string }).proxiedUrl
      ).toBe('https://disabled-custom.usebaci.com/products/x');

      // Disabled isolated host (*.mybaci.store) 307-redirects document GET, proxies Row 3 /robots.txt & Row 6 POST API, and returns 405 on POST storefront paths
      const disabledIsoDoc = await mf.dispatchFetch(
        'https://disabled-custom.mybaci.store/products/x',
        { redirect: 'manual' }
      );
      expect(disabledIsoDoc.status).toBe(307);
      expect(disabledIsoDoc.headers.get('location')).toBe(
        'https://disabled.example/products/x'
      );
      const disabledIsoRobots = await mf.dispatchFetch(
        'https://disabled-custom.mybaci.store/robots.txt',
        { redirect: 'manual' }
      );
      expect(disabledIsoRobots.status).toBe(200);
      expect(await disabledIsoRobots.json()).toMatchObject({
        proxiedUrl: 'https://disabled-custom.usebaci.com/robots.txt',
      });
      const disabledIsoApiPost = await mf.dispatchFetch(
        'https://disabled-custom.mybaci.store/api/newsletter/subscribe',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"email":"a@b.co"}',
          redirect: 'manual',
        }
      );
      expect(disabledIsoApiPost.status).toBe(200);
      expect(await disabledIsoApiPost.json()).toMatchObject({
        proxiedUrl:
          'https://disabled-custom.usebaci.com/api/newsletter/subscribe',
        method: 'POST',
      });
      const disabledIso405 = await mf.dispatchFetch(
        'https://disabled-custom.mybaci.store/products/x',
        { method: 'POST', body: 'x', redirect: 'manual' }
      );
      expect(disabledIso405.status).toBe(405);

      // Disabled edge state blocks R2 release asset serving (returns 404) so rollback never pins browsers/CDNs to stale release bundles
      const disabledBundleAsset = await mf.dispatchFetch(
        `https://disabled-custom.mybaci.store/_baci/assets/${DIGEST}/client.js`,
        { redirect: 'manual' }
      );
      expect(disabledBundleAsset.status).toBe(404);
      const disabledPublishedAsset = await mf.dispatchFetch(
        `https://disabled.example/published/disabled-custom/${DIGEST}/assets/hero-logo`,
        { redirect: 'manual' }
      );
      expect(disabledPublishedAsset.status).toBe(404);

      // User Worker HTML responses receive SHA-256 CSP hashes ONLY for recognized React Fizz/Next bootstrap scripts and block arbitrary inline scripts
      const fizzWorkerRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/products/fizz-stream'
      );
      expect(fizzWorkerRes.status).toBe(200);
      const fizzCsp =
        fizzWorkerRes.headers.get('content-security-policy') ?? '';
      const expectedFizzHash = `'sha256-${createHash('sha256').update('$RC("B:0","S:0")').digest('base64')}'`;
      const arbitraryInlineHash = `'sha256-${createHash('sha256').update('window.__arbitraryWorkerInline=1').digest('base64')}'`;
      expect(fizzCsp).toContain(expectedFizzHash);
      expect(fizzCsp).not.toContain(arbitraryInlineHash);

      // >8 MiB User Worker HTML with chunk-split >512 KiB Next.js Flight inline script receives per-response CSP nonce in workerd
      const hugeFizzRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/products/fizz-huge'
      );
      expect(hugeFizzRes.status).toBe(200);
      expect(hugeFizzRes.headers.get('content-length')).toBeNull();
      expect(hugeFizzRes.headers.get('content-encoding')).toBeNull();
      const hugeCsp = hugeFizzRes.headers.get('content-security-policy') ?? '';
      const hugeNonceMatch = /'nonce-([A-Za-z0-9+/=]{24})'/.exec(hugeCsp);
      expect(hugeNonceMatch).not.toBeNull();
      const hugeBody = await hugeFizzRes.text();
      expect(hugeBody).toContain(
        `<script nonce="${hugeNonceMatch?.[1]}">self.__next_f.push([1,"`
      );
      expect(hugeBody).toContain('<script>bad()</script>');
      expect(fizzCsp).not.toMatch(/script-src[^;]*'unsafe-inline'/);

      // Untrusted User Worker HTML with header-varying content and Cache-Control: public receives stripped headers and is forced to private, no-store, while static JS frame-error assets preserve governed public Cache-Control
      const workerHtmlVaryRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/products/cached-hero',
        {
          headers: {
            'user-agent': 'AttackerBot/1.0',
            'x-custom-vary': 'poison-value',
          },
        }
      );
      expect(workerHtmlVaryRes.headers.get('cache-control')).toBe(
        'private, no-store'
      );
      expect(await workerHtmlVaryRes.text()).toContain('ua=none;x=none');

      const anonStaticJsRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/_baci/assets/frame-error.abcdef012345.js'
      );
      expect(anonStaticJsRes.headers.get('cache-control')).toBe(
        'public, max-age=60, s-maxage=300'
      );
      const credStaticJsRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/_baci/assets/frame-error.abcdef012345.js',
        { headers: { cookie: '__Host-csrf-token=csrf1' } }
      );
      expect(credStaticJsRes.headers.get('cache-control')).toBe(
        'private, no-store'
      );
      const previewStaticJsRes = await mf.dispatchFetch(
        `https://${previewHost}/_baci/assets/frame-error.abcdef012345.js`
      );
      expect(previewStaticJsRes.headers.get('cache-control')).toBe(
        'private, no-store'
      );

      // End-to-end origin minting on isolated host: /api/blog/preview and /api/storefront/auth/session issue baci-edge-draft and baci-edge-auth cookies that unlock follow-up origin overrides
      const enableDraftRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/api/blog/preview?secret=valid&slug=iphone-17',
        { redirect: 'manual' }
      );
      expect(enableDraftRes.status).toBe(307);
      const mintedDraftJar = enableDraftRes.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ');
      expect(mintedDraftJar).toContain(
        '__prerender_bypass=minted-draft-secret'
      );
      expect(mintedDraftJar).toContain('baci-edge-draft=');
      const followUpDraftRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/blog/iphone-17',
        { headers: { cookie: mintedDraftJar } }
      );
      expect(await followUpDraftRes.json()).toMatchObject({
        proxiedUrl: 'https://orbit-gadgets.usebaci.com/blog/iphone-17',
        cookie: '__prerender_bypass=minted-draft-secret',
      });

      const crossTenantSessionRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/api/storefront/auth/session?merchantSlug=other-store'
      );
      expect(crossTenantSessionRes.status).toBe(403);
      const crossTenantPreviewRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/api/blog/preview?secret=valid&slug=iphone-17&merchantSlug=other-store'
      );
      expect(crossTenantPreviewRes.status).toBe(403);

      const enableAuthRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/api/storefront/auth/session',
        { headers: { cookie: 'sb-proj-auth-token=verified-supa-session' } }
      );
      expect(enableAuthRes.status).toBe(200);
      const mintedAuthCookie =
        enableAuthRes.headers
          .getSetCookie()
          .find((c) => c.startsWith('baci-edge-auth='))
          ?.split(';')[0] ?? '';
      expect(mintedAuthCookie).toMatch(/^baci-edge-auth=\d+\./);
      const followUpAuthRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/products/orbit-pro',
        {
          headers: {
            cookie: `sb-proj-auth-token=verified-supa-session; ${mintedAuthCookie}`,
          },
        }
      );
      expect(await followUpAuthRes.json()).toMatchObject({
        proxiedUrl: 'https://orbit-gadgets.usebaci.com/products/orbit-pro',
        cookie: 'sb-proj-auth-token=verified-supa-session',
      });

      // Custom domain with stale merchantSlug after rename_merchant_slug proxies to resolvedMerchantSlug instead of 404
      const renamedCustomRes = await mf.dispatchFetch(
        'https://renamed.example/products/x',
        { redirect: 'manual' }
      );
      expect(renamedCustomRes.status).toBe(200);
      expect(
        ((await renamedCustomRes.json()) as { proxiedUrl: string }).proxiedUrl
      ).toBe('https://renamed-new.usebaci.com/products/x');

      // Origin-rendered fallback pages on edge hosts can call relative /api/storefront/cart/bootstrap with CSRF + cart cookies
      const cartBootstrapRes = await mf.dispatchFetch(
        'https://orbit-gadgets.mybaci.store/api/storefront/cart/bootstrap',
        {
          method: 'POST',
          headers: {
            origin: 'https://orbit-gadgets.mybaci.store',
            cookie: `__Host-csrf-token=csrf123; tracking=drop-me`,
            'x-csrf-token': 'csrf123',
            'content-type': 'application/json',
          },
          body: '{}',
        }
      );
      expect(cartBootstrapRes.status).toBe(200);
      expect(cartBootstrapRes.headers.get('cache-control')).toBe(
        'private, no-store'
      );
      expect(cartBootstrapRes.headers.get('set-cookie')).toContain(
        `baci-cart-${MERCHANT_ID}=cp1.boot.sig`
      );
      expect(await cartBootstrapRes.json()).toMatchObject({
        proxiedUrl:
          'https://orbit-gadgets.usebaci.com/api/storefront/cart/bootstrap',
        cookie: '__Host-csrf-token=csrf123',
        originHeader: 'https://orbit-gadgets.usebaci.com',
      });

      // Preview descriptor missing previewExpiresAt fails closed with 404 at dispatch
      const missingExpiryPreviewRes = await mf.dispatchFetch(
        `https://no-expiry--${previewPrefix}.baci-preview.com/`
      );
      expect(missingExpiryPreviewRes.status).toBe(404);
    } finally {
      await mf.dispose();
    }
  });
});
