import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/domain-cache-simple', () => ({
  getCustomDomainForSlug: vi.fn(),
}));
vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));

import { getCustomDomainForSlug } from '@/lib/domain-cache-simple';
import { getRequestSubdomain, runSubdomainRouting } from './subdomain-routing';

describe('subdomain routing', () => {
  beforeEach(() => {
    vi.mocked(getCustomDomainForSlug).mockReset();
  });

  it.each([
    'GET',
    'HEAD',
    'POST',
    'OPTIONS',
  ])('forwards %s API requests without a forward-domain lookup', async (method) => {
    const response = await runSubdomainRouting(
      new NextRequest('https://shop.usebaci.com/api/orders', { method }),
      '/api/orders',
      'shop.usebaci.com',
      'Mozilla',
      'shop'
    );
    expect(response?.headers.get('x-middleware-next')).toBe('1');
    expect(response?.headers.get('x-middleware-request-x-merchant-slug')).toBe(
      'shop'
    );
    expect(getCustomDomainForSlug).not.toHaveBeenCalled();
  });

  it.each([
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
  ])('rewrites %s storefront requests without a forward-domain lookup', async (method) => {
    const response = await runSubdomainRouting(
      new NextRequest('https://shop.usebaci.com/products/phone', { method }),
      '/products/phone',
      'shop.usebaci.com',
      'Mozilla',
      'shop'
    );
    expect(response?.headers.get('x-middleware-rewrite')).toBe(
      'https://shop.usebaci.com/shop.usebaci.com/products/phone?__baci_metadata_cache_bucket=streaming'
    );
    expect(getCustomDomainForSlug).not.toHaveBeenCalled();
  });

  it.each([
    'GET',
    'HEAD',
  ])('preserves %s custom-domain redirects and query strings', async (method) => {
    vi.mocked(getCustomDomainForSlug).mockResolvedValue('shop.example');
    const response = await runSubdomainRouting(
      new NextRequest('https://shop.usebaci.com/products/phone?ref=email', {
        method,
      }),
      '/products/phone',
      'shop.usebaci.com',
      'Mozilla',
      'shop'
    );
    expect(response?.headers.get('location')).toBe(
      'https://shop.example/products/phone?ref=email'
    );
    expect(response?.status).toBe(301);
    expect(getCustomDomainForSlug).toHaveBeenCalledExactlyOnceWith('shop');
  });

  it.each([
    '/cart',
    '/checkout',
    '/order-success/123',
    '/track-order',
  ])('keeps %s on the trusted platform subdomain instead of 301-redirecting back to the custom domain', async (pathname) => {
    vi.mocked(getCustomDomainForSlug).mockResolvedValue('shop.example');
    const response = await runSubdomainRouting(
      new NextRequest(`https://shop.usebaci.com${pathname}`),
      pathname,
      'shop.usebaci.com',
      'Mozilla',
      'shop'
    );
    expect(response?.status).not.toBe(301);
    expect(response?.headers.get('location')).toBeNull();
    expect(response?.headers.get('x-middleware-rewrite')).toContain(
      `https://shop.usebaci.com/shop.usebaci.com${pathname}`
    );
    expect(getCustomDomainForSlug).not.toHaveBeenCalled();
  });

  it('preserves the terms alias redirect on the custom domain', async () => {
    vi.mocked(getCustomDomainForSlug).mockResolvedValue('shop.example');
    const response = await runSubdomainRouting(
      new NextRequest('https://shop.usebaci.com/terms-of-service?ref=email'),
      '/terms-of-service',
      'shop.usebaci.com',
      'Mozilla',
      'shop'
    );
    expect(response?.headers.get('location')).toBe(
      'https://shop.example/terms?ref=email'
    );
    expect(response?.status).toBe(301);
  });

  it('extracts local and platform merchant labels without accepting nested labels', () => {
    expect(getRequestSubdomain('shop.localhost')).toBe('shop');
    expect(getRequestSubdomain('shop.usebaci.com')).toBe('shop');
    expect(getRequestSubdomain('deep.shop.usebaci.com')).toBeNull();
  });

  it('strips port from localhost subdomain hostnames before rewriting', async () => {
    const response = await runSubdomainRouting(
      new NextRequest('http://shop.localhost:3000/products', {
        method: 'POST',
      }),
      '/products',
      'shop.localhost:3000',
      'Mozilla',
      'shop'
    );
    expect(response?.headers.get('x-middleware-rewrite')).toBe(
      'http://shop.localhost:3000/shop.localhost/products?__baci_metadata_cache_bucket=streaming'
    );
  });

  it('does not claim requests without a subdomain', async () => {
    await expect(
      runSubdomainRouting(
        new NextRequest('https://usebaci.com/products'),
        '/products',
        'usebaci.com',
        'Mozilla',
        null
      )
    ).resolves.toBeNull();
  });

  it('emits a reversible 307 redirect when custom_storefront_edge_enabled is active', async () => {
    vi.mocked(getCustomDomainForSlug).mockResolvedValue('shop.example');
    const edgeMod = await import('./edge-storefront-routing');
    const spy = vi
      .spyOn(edgeMod, 'getEdgeStorefrontRoutingForSlug')
      .mockResolvedValue({
        edgeEnabled: true,
        customDomain: 'shop.example',
        edgeSwitchedAt: '2026-12-06T00:00:00Z',
      });
    try {
      const response = await runSubdomainRouting(
        new NextRequest('https://shop.usebaci.com/products/phone?ref=edge'),
        '/products/phone',
        'shop.usebaci.com',
        'Mozilla',
        'shop'
      );
      expect(response?.status).toBe(307);
      expect(response?.headers.get('cache-control')).toBe('private, no-store');
      expect(response?.headers.get('location')).toBe(
        'https://shop.example/products/phone?ref=edge'
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('fails open on <slug>.usebaci.com during a routing-RPC outage instead of redirecting via a stale separately-cached custom domain', async () => {
    vi.mocked(getCustomDomainForSlug).mockResolvedValue(
      'stale-released.example'
    );
    const edgeMod = await import('./edge-storefront-routing');
    const spy = vi
      .spyOn(edgeMod, 'getEdgeStorefrontRoutingForSlug')
      .mockResolvedValue({
        edgeEnabled: false,
        customDomain: null,
        edgeSwitchedAt: null,
        lookupFailed: true,
      });
    try {
      const response = await runSubdomainRouting(
        new NextRequest('https://shop.usebaci.com/products/phone'),
        '/products/phone',
        'shop.usebaci.com',
        'Mozilla',
        'shop'
      );
      expect(response?.headers.get('location')).toBeNull();
      expect(response?.headers.get('x-middleware-rewrite')).toContain(
        'https://shop.usebaci.com/shop.usebaci.com/products/phone'
      );

      const termsDuringOutage = await runSubdomainRouting(
        new NextRequest('https://shop.usebaci.com/terms-of-service'),
        '/terms-of-service',
        'shop.usebaci.com',
        'Mozilla',
        'shop'
      );
      expect(termsDuringOutage?.headers.get('location')).toBe(
        'https://shop.usebaci.com/terms'
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('trusts authoritative RPC null or primary custom_domain over stale domain-cache and emits Clear-Site-Data for isolated-only edge merchants', async () => {
    vi.mocked(getCustomDomainForSlug).mockResolvedValue('stale-domain.example');
    const edgeMod = await import('./edge-storefront-routing');
    const spy = vi
      .spyOn(edgeMod, 'getEdgeStorefrontRoutingForSlug')
      .mockResolvedValueOnce({
        edgeEnabled: false,
        customDomain: null,
        edgeSwitchedAt: null,
      })
      .mockResolvedValueOnce({
        edgeEnabled: false,
        customDomain: 'primary-a.example',
        edgeSwitchedAt: null,
      })
      .mockResolvedValueOnce({
        edgeEnabled: true,
        customDomain: null,
        edgeSwitchedAt: new Date(Date.now() - 60_000).toISOString(),
      });
    try {
      const releasedRes = await runSubdomainRouting(
        new NextRequest('https://shop.usebaci.com/products/phone'),
        '/products/phone',
        'shop.usebaci.com',
        'Mozilla',
        'shop'
      );
      expect(releasedRes?.headers.get('location')).toBeNull();

      const primaryRes = await runSubdomainRouting(
        new NextRequest('https://shop.usebaci.com/products/phone'),
        '/products/phone',
        'shop.usebaci.com',
        'Mozilla',
        'shop'
      );
      expect(primaryRes?.status).toBe(301);
      expect(primaryRes?.headers.get('location')).toBe(
        'https://primary-a.example/products/phone'
      );

      const isolatedRes = await runSubdomainRouting(
        new NextRequest('https://shop.usebaci.com/products/phone'),
        '/products/phone',
        'shop.usebaci.com',
        'Mozilla',
        'shop'
      );
      expect(isolatedRes?.status).toBe(307);
      expect(isolatedRes?.headers.get('location')).toBe(
        'https://shop.mybaci.store/products/phone'
      );
      expect(isolatedRes?.headers.get('clear-site-data')).toBe(
        '"cache", "executionContexts"'
      );
    } finally {
      spy.mockRestore();
    }
  });
});
