import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: vi.fn(),
}));

import { createPublicClient } from '@/lib/supabase/public';
import {
  buildReversibleEdgeStorefrontRedirect,
  getEdgeStorefrontRoutingForSlug,
  invalidateEdgeStorefrontRoutingCacheForSlug,
  resetEdgeStorefrontRoutingCacheForTests,
} from './edge-storefront-routing';

describe('edge-storefront-routing resolver, cache, kill switch, and hostname safety', () => {
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.STOREFRONT_EDGE_ROUTING_ENABLED;
    delete process.env.STOREFRONT_EDGE_PROXY_SECRET;
    resetEdgeStorefrontRoutingCacheForTests();
    vi.restoreAllMocks();
  });

  it('resolves and caches resolve_storefront_edge_routing and fails closed on malformed RPC custom_domain values', async () => {
    expect((await getEdgeStorefrontRoutingForSlug('orbit')).edgeEnabled).toBe(
      false
    );

    process.env.STOREFRONT_EDGE_ROUTING_ENABLED = 'true';
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          edge_enabled: true,
          custom_domain: '  Orbit.Example  ',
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

    // Malformed RPC custom_domain (userinfo, port, path, scheme) fails closed to direct serving on <slug>.usebaci.com
    for (const malformed of [
      'orbit.example@evil.example',
      'orbit.example:8443',
      'orbit.example/evil',
      'https://orbit.example',
    ]) {
      resetEdgeStorefrontRoutingCacheForTests();
      rpc.mockResolvedValueOnce({
        data: [
          {
            edge_enabled: true,
            custom_domain: malformed,
            edge_switched_at: '2026-12-06T00:00:00Z',
          },
        ],
        error: null,
      });
      const corrupt = await getEdgeStorefrontRoutingForSlug('orbit');
      expect(corrupt.edgeEnabled).toBe(false);
      expect(corrupt.customDomain).toBeNull();
      expect(corrupt.rpcBypassed).toBeUndefined();
    }
  });

  it('preserves reversible 307 + private, no-store redirects for switched merchants and active kill switches', async () => {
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

  it('short-caches transient RPC failure (5s) and fails open on <slug>.usebaci.com', async () => {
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
    expect(
      buildReversibleEdgeStorefrontRedirect({
        request: req,
        subdomain: 'orbit',
        pathname: '/products/pro',
        customDomain: 'stale-released.example',
        edgeEnabled: failed.edgeEnabled,
        lookupFailed: failed.lookupFailed,
        isMachineOrSitemapPath: false,
      })
    ).toBeNull();

    vi.advanceTimersByTime(5_001);
    expect((await getEdgeStorefrontRoutingForSlug('orbit')).edgeEnabled).toBe(
      true
    );
    expect(rpc).toHaveBeenCalledTimes(2);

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
    expect((await getEdgeStorefrontRoutingForSlug('orbit')).edgeEnabled).toBe(
      false
    );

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
    expect((await getEdgeStorefrontRoutingForSlug('orbit')).edgeEnabled).toBe(
      true
    );

    rpc.mockResolvedValueOnce({ data: null, error: { message: 'outage' } });
    vi.advanceTimersByTime(5_001);
    const afterOutage = await getEdgeStorefrontRoutingForSlug('orbit');
    expect(afterOutage.lookupFailed).toBe(true);
    expect(afterOutage.customDomain).toBeNull();
  });
});
