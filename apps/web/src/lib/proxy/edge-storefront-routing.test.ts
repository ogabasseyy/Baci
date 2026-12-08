import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getBlogPreviewSecret } from '@/env';
import {
  BLOG_DRAFT_SESSION_COOKIE_NAME,
  mintMerchantBlogDraftCookie,
} from '@/lib/blog-preview-token';
import { ROW4_COMMERCE_SEGMENTS } from '../../../../storefront-edge-platform/src/dispatch/waterfall-patterns';
import {
  buildReversibleEdgeStorefrontRedirect,
  EDGE_DELEGATED_PLATFORM_SEGMENTS,
  normalizeBareCustomHostname,
  resetEdgeStorefrontRoutingCacheForTests,
} from './edge-storefront-routing';

describe('edge-storefront-routing', () => {
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.STOREFRONT_EDGE_ROUTING_ENABLED;
    delete process.env.STOREFRONT_EDGE_PROXY_SECRET;
    resetEdgeStorefrontRoutingCacheForTests();
    vi.restoreAllMocks();
  });

  it('emits reversible 307 redirects with private, no-store when edgeEnabled is true and preserves 301 when false', () => {
    const req = new NextRequest('https://orbit.usebaci.com/products/pro?v=1');
    process.env.STOREFRONT_EDGE_ROUTING_ENABLED = 'true';

    // Never-edge-enabled merchants preserve permanent 301 custom-domain redirects even when STOREFRONT_EDGE_ROUTING_ENABLED=true
    const legacy = buildReversibleEdgeStorefrontRedirect({
      request: req,
      subdomain: 'orbit',
      pathname: '/products/pro',
      customDomain: 'orbit.example',
      edgeEnabled: false,
      edgeSwitchedAt: null,
      isMachineOrSitemapPath: false,
    });
    expect(legacy?.status).toBe(301);
    expect(legacy?.headers.get('cache-control')).toBeNull();
    expect(legacy?.headers.get('location')).toBe(
      'https://orbit.example/products/pro?v=1'
    );

    // Rolled-back merchants with prior edgeSwitchedAt history emit reversible 307 + private, no-store
    const rolledBack = buildReversibleEdgeStorefrontRedirect({
      request: req,
      subdomain: 'orbit',
      pathname: '/products/pro',
      customDomain: 'orbit.example',
      edgeEnabled: false,
      edgeSwitchedAt: '2026-12-06T00:00:00Z',
      isMachineOrSitemapPath: false,
    });
    expect(rolledBack?.status).toBe(307);
    expect(rolledBack?.headers.get('cache-control')).toBe('private, no-store');

    const edgeCustom = buildReversibleEdgeStorefrontRedirect({
      request: req,
      subdomain: 'orbit',
      pathname: '/products/pro',
      customDomain: 'orbit.example',
      edgeEnabled: true,
      isMachineOrSitemapPath: false,
    });
    expect(edgeCustom?.status).toBe(307);
    expect(edgeCustom?.headers.get('cache-control')).toBe('private, no-store');
    expect(edgeCustom?.headers.get('location')).toBe(
      'https://orbit.example/products/pro?v=1'
    );

    const edgeSubdomain = buildReversibleEdgeStorefrontRedirect({
      request: req,
      subdomain: 'orbit',
      pathname: '/products/pro',
      customDomain: null,
      edgeEnabled: true,
      edgeSwitchedAt: new Date(Date.now() - 3_600_000).toISOString(),
      isMachineOrSitemapPath: false,
    });
    expect(edgeSubdomain?.status).toBe(307);
    expect(edgeSubdomain?.headers.get('location')).toBe(
      'https://orbit.mybaci.store/products/pro?v=1'
    );
    expect(edgeSubdomain?.headers.get('clear-site-data')).toBe(
      '"cache", "executionContexts"'
    );
    expect(edgeCustom?.headers.get('clear-site-data')).toBeNull();

    // Unauthenticated x-baci-edge-proxy header cannot bypass 307 cutover; only verified shared secret can
    const spoofedReq = new NextRequest(
      'https://orbit.usebaci.com/products/pro',
      {
        headers: { 'x-baci-edge-proxy': '1', 'x-baci-edge-proxy-token': 'bad' },
      }
    );
    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: spoofedReq,
        subdomain: 'orbit',
        pathname: '/products/pro',
        customDomain: 'orbit.example',
        edgeEnabled: true,
        isMachineOrSitemapPath: false,
      })?.status
    ).toBe(307);

    const sharedSecret = 's'.repeat(32);
    process.env.STOREFRONT_EDGE_PROXY_SECRET = sharedSecret;
    const verifiedProxyReq = new NextRequest(
      'https://orbit.usebaci.com/blog/post',
      { headers: { 'x-baci-edge-proxy-token': sharedSecret } }
    );
    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: verifiedProxyReq,
        subdomain: 'orbit',
        pathname: '/blog/post',
        customDomain: 'orbit.example',
        edgeEnabled: true,
        isMachineOrSitemapPath: false,
      })
    ).toBeNull();
    // Custom-domain rollback (edgeEnabled=false) with verified edge proxy token must NOT 301-redirect back to customDomain
    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: verifiedProxyReq,
        subdomain: 'orbit',
        pathname: '/products/pro',
        customDomain: 'orbit.example',
        edgeEnabled: false,
        isMachineOrSitemapPath: false,
      })
    ).toBeNull();
    // Edge-delegated Row 4 utility/commerce paths (/quiz, /repairs, /imei-check, /santa-savings) never loop back to edge
    expect([...EDGE_DELEGATED_PLATFORM_SEGMENTS].sort()).toEqual(
      [...ROW4_COMMERCE_SEGMENTS].sort()
    );
    for (const utilityPath of [
      '/quiz/live',
      '/repairs',
      '/imei-check',
      '/santa-savings',
    ]) {
      const utilReq = new NextRequest(
        `https://orbit.usebaci.com${utilityPath}`
      );
      for (const edgeEnabled of [true, false]) {
        expect(
          buildReversibleEdgeStorefrontRedirect({
            request: utilReq,
            subdomain: 'orbit',
            pathname: utilityPath,
            customDomain: 'orbit.example',
            edgeEnabled,
            isMachineOrSitemapPath: false,
          })
        ).toBeNull();
      }
    }

    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: req,
        subdomain: 'orbit',
        pathname: '/sitemap.xml',
        customDomain: null,
        edgeEnabled: true,
        isMachineOrSitemapPath: true,
      })
    ).toBeNull();

    // Unverified or cross-merchant __prerender_bypass cookies CANNOT bypass 307 edge routing; only an HMAC-verified tenant draft cookie stays on <slug>.usebaci.com
    const activeBlogSecret = getBlogPreviewSecret();
    for (const badCookie of [
      '__prerender_bypass=forged-by-visitor',
      `__prerender_bypass=draft-token; ${BLOG_DRAFT_SESSION_COOKIE_NAME}=${mintMerchantBlogDraftCookie({ secret: activeBlogSecret, merchantId: '99999999-9999-4999-8999-999999999999', merchantSlug: 'other-merchant' })}`,
    ]) {
      const badReq = new NextRequest('https://orbit.usebaci.com/blog/post', {
        headers: { cookie: badCookie },
      });
      expect(
        buildReversibleEdgeStorefrontRedirect({
          request: badReq,
          subdomain: 'orbit',
          pathname: '/blog/post',
          customDomain: 'orbit.example',
          edgeEnabled: true,
          isMachineOrSitemapPath: false,
        })?.status
      ).toBe(307);
    }

    const orbitProof = mintMerchantBlogDraftCookie({
      secret: activeBlogSecret,
      merchantId: '11111111-1111-4111-8111-111111111111',
      merchantSlug: 'orbit',
    });
    const verifiedDraftReq = new NextRequest(
      'https://orbit.usebaci.com/blog/post',
      {
        headers: {
          cookie: `__prerender_bypass=draft-token; ${BLOG_DRAFT_SESSION_COOKIE_NAME}=${orbitProof}`,
        },
      }
    );
    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: verifiedDraftReq,
        subdomain: 'orbit',
        pathname: '/blog/post',
        customDomain: 'orbit.example',
        edgeEnabled: true,
        isMachineOrSitemapPath: false,
      })
    ).toBeNull();
    const rscReq = new NextRequest('https://orbit.usebaci.com/products/pro', {
      headers: { rsc: '1' },
    });
    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: rscReq,
        subdomain: 'orbit',
        pathname: '/products/pro',
        customDomain: null,
        edgeEnabled: true,
        isMachineOrSitemapPath: false,
      })
    ).toBeNull();
    const authReq = new NextRequest('https://orbit.usebaci.com/products/pro', {
      headers: { cookie: 'sb-proj-auth-token=jwt123' },
    });
    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: authReq,
        subdomain: 'orbit',
        pathname: '/products/pro',
        customDomain: null,
        edgeEnabled: true,
        isMachineOrSitemapPath: false,
      })
    ).toBeNull();

    // Normalizes valid mixed-case custom domains and fails closed (returns null -> serves on <slug>.usebaci.com) on malformed authorities
    expect(normalizeBareCustomHostname('  Shop.Orbit.Example  ')).toBe(
      'shop.orbit.example'
    );
    for (const badHost of [
      'orbit.example@evil.example',
      'orbit.example:8443',
      'orbit.example/evil',
      'https://orbit.example',
      'orbit .example',
      '127.0.0.1',
      'localhost',
    ]) {
      expect(normalizeBareCustomHostname(badHost)).toBeNull();
      for (const edgeEnabled of [false, true]) {
        expect(
          buildReversibleEdgeStorefrontRedirect({
            request: req,
            subdomain: 'orbit',
            pathname: '/products/pro',
            customDomain: badHost,
            edgeEnabled,
            isMachineOrSitemapPath: false,
          })
        ).toBeNull();
      }
    }
  });
});
