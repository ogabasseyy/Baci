import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: vi.fn(),
}));

import { createPublicClient } from '@/lib/supabase/public';
import {
  buildReversibleEdgeStorefrontRedirect,
  getEdgeStorefrontRoutingForSlug,
  resetEdgeStorefrontRoutingCacheForTests,
} from './edge-storefront-routing';

describe('edge-storefront-routing', () => {
  afterEach(() => {
    delete process.env.STOREFRONT_EDGE_ROUTING_ENABLED;
    resetEdgeStorefrontRoutingCacheForTests();
    vi.restoreAllMocks();
  });

  it('emits reversible 307 redirects with private, no-store when edgeEnabled is true and preserves 301 when false', () => {
    const req = new NextRequest('https://orbit.usebaci.com/products/pro?v=1');

    const legacy = buildReversibleEdgeStorefrontRedirect({
      request: req,
      subdomain: 'orbit',
      pathname: '/products/pro',
      customDomain: 'orbit.example',
      edgeEnabled: false,
      isMachineOrSitemapPath: false,
    });
    expect(legacy?.status).toBe(301);
    expect(legacy?.headers.get('location')).toBe(
      'https://orbit.example/products/pro?v=1'
    );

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
      isMachineOrSitemapPath: false,
    });
    expect(edgeSubdomain?.status).toBe(307);
    expect(edgeSubdomain?.headers.get('location')).toBe(
      'https://orbit.mybaci.store/products/pro?v=1'
    );

    // Machine-readable / sitemap / edge-proxied requests never loop back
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
  });

  it('marks transient RPC failure as lookupFailed without caching or emitting permanent 301', async () => {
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
    expect(failed.lookupFailed).toBe(true);

    const req = new NextRequest('https://orbit.usebaci.com/products/pro');
    const fallbackRedirect = buildReversibleEdgeStorefrontRedirect({
      request: req,
      subdomain: 'orbit',
      pathname: '/products/pro',
      customDomain: 'orbit.example',
      edgeEnabled: failed.edgeEnabled,
      lookupFailed: failed.lookupFailed,
      isMachineOrSitemapPath: false,
    });
    expect(fallbackRedirect?.status).toBe(307);
    expect(fallbackRedirect?.headers.get('cache-control')).toBe(
      'private, no-store'
    );

    const recovered = await getEdgeStorefrontRoutingForSlug('orbit');
    expect(recovered.edgeEnabled).toBe(true);
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
