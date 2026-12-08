import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: vi.fn(),
}));

import { createPublicClient } from '@/lib/supabase/public';
import { ROW4_COMMERCE_SEGMENTS } from '../../../../storefront-edge-platform/src/dispatch/waterfall-patterns';
import {
  buildReversibleEdgeStorefrontRedirect,
  EDGE_DELEGATED_PLATFORM_SEGMENTS,
  getEdgeStorefrontRoutingForSlug,
  invalidateEdgeStorefrontRoutingCacheForSlug,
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

    // Next.js draft-mode cookies, authenticated sessions, RSC router-data, and Markdown negotiation stay on <slug>.usebaci.com
    const draftReq = new NextRequest('https://orbit.usebaci.com/blog/post', {
      headers: { cookie: '__prerender_bypass=draft-token' },
    });
    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: draftReq,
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
  });

  it('resolves and caches resolve_storefront_edge_routing only when STOREFRONT_EDGE_ROUTING_ENABLED=true', async () => {
    expect((await getEdgeStorefrontRoutingForSlug('orbit')).edgeEnabled).toBe(
      false
    );

    process.env.STOREFRONT_EDGE_ROUTING_ENABLED = 'true';
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          edge_enabled: true,
          custom_domain: 'orbit.example',
          edge_switched_at: '2026-12-06T00:00:00Z',
        },
      ],
      error: null,
    });
    vi.mocked(createPublicClient).mockReturnValue({ rpc } as never);

    const first = await getEdgeStorefrontRoutingForSlug('orbit');
    const second = await getEdgeStorefrontRoutingForSlug('orbit');
    expect(first).toEqual({
      edgeEnabled: true,
      customDomain: 'orbit.example',
      edgeSwitchedAt: '2026-12-06T00:00:00Z',
    });
    expect(second).toEqual(first);
    expect(rpc).toHaveBeenCalledTimes(1);

    invalidateEdgeStorefrontRoutingCacheForSlug('orbit');
    await getEdgeStorefrontRoutingForSlug('orbit');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('preserves reversible 307 + private, no-store redirects for merchants with persisted edge_switched_at when STOREFRONT_EDGE_ROUTING_ENABLED is unset or false', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          edge_enabled: true,
          custom_domain: 'orbit.example',
          edge_switched_at: '2026-12-06T00:00:00Z',
        },
      ],
      error: null,
    });
    vi.mocked(createPublicClient).mockReturnValue({ rpc } as never);

    for (const flagVal of [undefined, 'false']) {
      resetEdgeStorefrontRoutingCacheForTests();
      if (flagVal === undefined) {
        delete process.env.STOREFRONT_EDGE_ROUTING_ENABLED;
      } else {
        process.env.STOREFRONT_EDGE_ROUTING_ENABLED = flagVal;
      }
      const bypassed = await getEdgeStorefrontRoutingForSlug('orbit');
      expect(bypassed.edgeEnabled).toBe(false);
      expect(bypassed.edgeSwitchedAt).toBe('2026-12-06T00:00:00Z');
      const res = buildReversibleEdgeStorefrontRedirect({
        request: new NextRequest('https://orbit.usebaci.com/products/pro'),
        subdomain: 'orbit',
        pathname: '/products/pro',
        customDomain: bypassed.customDomain,
        edgeEnabled: bypassed.edgeEnabled,
        edgeSwitchedAt: bypassed.edgeSwitchedAt,
        forceTemporaryRedirect: bypassed.forceTemporaryRedirect,
        isMachineOrSitemapPath: false,
      });
      expect(res?.status).toBe(307);
      expect(res?.headers.get('cache-control')).toBe('private, no-store');
    }

    // Explicit kill switch (STOREFRONT_EDGE_ROUTING_ENABLED='false') propagates forceTemporaryRedirect=true
    // even for a merchant row with custom_domain and no persisted edge_switched_at, preventing cached 301s
    resetEdgeStorefrontRoutingCacheForTests();
    process.env.STOREFRONT_EDGE_ROUTING_ENABLED = 'false';
    rpc.mockResolvedValueOnce({
      data: [
        {
          edge_enabled: false,
          custom_domain: 'never-switched.example',
          edge_switched_at: null,
        },
      ],
      error: null,
    });
    const killSwitchNeverSwitched =
      await getEdgeStorefrontRoutingForSlug('orbit');
    expect(killSwitchNeverSwitched).toEqual({
      edgeEnabled: false,
      customDomain: 'never-switched.example',
      edgeSwitchedAt: null,
      forceTemporaryRedirect: true,
    });
    const killSwitchRes = buildReversibleEdgeStorefrontRedirect({
      request: new NextRequest('https://orbit.usebaci.com/products/pro'),
      subdomain: 'orbit',
      pathname: '/products/pro',
      customDomain: killSwitchNeverSwitched.customDomain,
      edgeEnabled: killSwitchNeverSwitched.edgeEnabled,
      edgeSwitchedAt: killSwitchNeverSwitched.edgeSwitchedAt,
      forceTemporaryRedirect: killSwitchNeverSwitched.forceTemporaryRedirect,
      isMachineOrSitemapPath: false,
    });
    expect(killSwitchRes?.status).toBe(307);
    expect(killSwitchRes?.headers.get('cache-control')).toBe(
      'private, no-store'
    );
    expect(killSwitchRes?.headers.get('location')).toBe(
      'https://never-switched.example/products/pro'
    );
  });

  it('short-caches transient RPC failure (5s) and fails open on <slug>.usebaci.com even when a separate stale customDomain is passed', async () => {
    vi.useFakeTimers();
    process.env.STOREFRONT_EDGE_ROUTING_ENABLED = 'true';
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { message: 'timeout' } })
      .mockResolvedValueOnce({
        data: [
          {
            edge_enabled: true,
            custom_domain: 'orbit.example',
            edge_switched_at: null,
          },
        ],
        error: null,
      });
    vi.mocked(createPublicClient).mockReturnValue({ rpc } as never);

    const failed = await getEdgeStorefrontRoutingForSlug('orbit');
    const cachedFailure = await getEdgeStorefrontRoutingForSlug('orbit');
    expect(failed.lookupFailed).toBe(true);
    expect(cachedFailure.lookupFailed).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(1);

    const req = new NextRequest('https://orbit.usebaci.com/products/pro');
    const fallbackRedirect = buildReversibleEdgeStorefrontRedirect({
      request: req,
      subdomain: 'orbit',
      pathname: '/products/pro',
      customDomain: 'stale-released.example',
      edgeEnabled: failed.edgeEnabled,
      lookupFailed: failed.lookupFailed,
      isMachineOrSitemapPath: false,
    });
    expect(fallbackRedirect).toBeNull();

    vi.advanceTimersByTime(5_001);
    const recovered = await getEdgeStorefrontRoutingForSlug('orbit');
    expect(recovered.edgeEnabled).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(2);

    // Positive edgeEnabled=true entries expire after 5s (matching publication-gate) so rollback stops 307-bouncing within 5s
    rpc.mockResolvedValueOnce({
      data: [
        {
          edge_enabled: false,
          custom_domain: 'orbit.example',
          edge_switched_at: null,
        },
      ],
      error: null,
    });
    vi.advanceTimersByTime(5_001);
    const switchedOff = await getEdgeStorefrontRoutingForSlug('orbit');
    expect(switchedOff.edgeEnabled).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(3);

    // Disabled entries also expire after 5s so off -> on edge activation propagates within the 5s bound
    rpc.mockResolvedValueOnce({
      data: [
        {
          edge_enabled: true,
          custom_domain: 'orbit.example',
          edge_switched_at: '2026-12-10T00:00:00Z',
        },
      ],
      error: null,
    });
    vi.advanceTimersByTime(5_001);
    const switchedBackOn = await getEdgeStorefrontRoutingForSlug('orbit');
    expect(switchedBackOn.edgeEnabled).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(4);

    // Domain removed before an outage after 5s TTL expiry never reuses the expired cached customDomain
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'outage' } });
    vi.advanceTimersByTime(5_001);
    const afterExpiryOutage = await getEdgeStorefrontRoutingForSlug('orbit');
    expect(afterExpiryOutage.lookupFailed).toBe(true);
    expect(afterExpiryOutage.customDomain).toBeNull();
    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: req,
        subdomain: 'orbit',
        pathname: '/products/pro',
        customDomain: afterExpiryOutage.customDomain,
        edgeEnabled: afterExpiryOutage.edgeEnabled,
        lookupFailed: afterExpiryOutage.lookupFailed,
        isMachineOrSitemapPath: false,
      })
    ).toBeNull();
  });
});
