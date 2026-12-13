import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue('shop'),
}));

vi.mock('@/lib/redis', () => ({ getRedis: () => null }));

import {
  __resetRateLimitStoreForTesting,
  checkRateLimit,
} from '@/lib/rate-limit';
import { getApiSecurityContext, runApiSecurityStage } from './api-security';
import { runCustomDomainApiRouting } from './custom-domain-api-routing';

describe('custom-domain API routing', () => {
  beforeEach(() => {
    __resetRateLimitStoreForTesting();
  });

  it.each([
    'shop',
    'shipping',
  ])('charges eligibility once for current slug %s even when excluded from alias matching', async (slug) => {
    const path = '/api/storefront/pay-on-delivery/eligibility';
    const host = 'shop.example';
    const prefixed = `/${slug}${path}`;
    const init = { method: 'POST', headers: { 'x-real-ip': '192.0.2.1' } };
    const context = {
      domain: host,
      domainMerchantSlug: slug,
      domainPathSegments: prefixed.split('/').filter(Boolean),
      normalizedRequestHost: host,
      requestHostHadWww: false,
    };
    const canonical = new NextRequest(`https://${host}${path}`, init);
    for (let i = 0; i < 49; i++) await checkRateLimit(canonical);

    async function dispatch() {
      const req = new NextRequest(`https://${host}${prefixed}`, init);
      const early = await runApiSecurityStage(
        req,
        getApiSecurityContext(prefixed, host, 'POST')
      );
      return (
        early ??
        runCustomDomainApiRouting(req, prefixed, host, 'Mozilla', context)
      );
    }
    expect((await dispatch())?.headers.get('x-middleware-rewrite')).toBe(
      canonical.url
    );
    expect((await dispatch())?.status).toBe(429);
  });

  it('removes a current merchant slug prefix before forwarding API requests', async () => {
    const response = await runCustomDomainApiRouting(
      new NextRequest('https://shop.example/shop/api/orders'),
      '/shop/api/orders',
      'shop.example',
      'Mozilla',
      {
        domain: 'shop.example',
        domainMerchantSlug: 'shop',
        domainPathSegments: ['shop', 'api', 'orders'],
        normalizedRequestHost: 'shop.example',
        requestHostHadWww: false,
      }
    );
    expect(response?.headers.get('x-middleware-rewrite')).toBe(
      'https://shop.example/api/orders'
    );
  });

  it('does not claim non-API custom-domain paths', async () => {
    await expect(
      runCustomDomainApiRouting(
        new NextRequest('https://shop.example/products'),
        '/products',
        'shop.example',
        'Mozilla',
        {
          domain: 'shop.example',
          domainMerchantSlug: 'shop',
          domainPathSegments: ['products'],
          normalizedRequestHost: 'shop.example',
          requestHostHadWww: false,
        }
      )
    ).resolves.toBeNull();
  });

  it('keeps the retired unlock-orders alias API subtree rewritable', async () => {
    const response = await runCustomDomainApiRouting(
      new NextRequest(
        'https://shop.example/unlock-orders/api/storefront/customer'
      ),
      '/unlock-orders/api/storefront/customer',
      'shop.example',
      'Mozilla',
      {
        domain: 'shop.example',
        domainMerchantSlug: 'shop',
        domainPathSegments: ['unlock-orders', 'api', 'storefront', 'customer'],
        normalizedRequestHost: 'shop.example',
        requestHostHadWww: false,
      }
    );

    expect(response?.headers.get('x-middleware-rewrite')).toBe(
      'https://shop.example/api/storefront/customer'
    );
  });
});
