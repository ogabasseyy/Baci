import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/proxy/retired-slug', () => ({
  resolveRetiredSlugRedirect: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/domain-cache-simple', () => ({
  getCustomDomainForSlug: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue('current-shop'),
}));
vi.mock('@/lib/redis', () => ({ getRedis: () => null }));

import { resolveRetiredSlugRedirect } from '@/lib/proxy/retired-slug';
import {
  __resetRateLimitStoreForTesting,
  checkRateLimit,
} from '@/lib/rate-limit';
import { getApiSecurityContext, runApiSecurityStage } from './api-security';
import { runSlugRoutingStage } from './slug-routing';

describe('root slug routing', () => {
  beforeEach(() => {
    __resetRateLimitStoreForTesting();
  });

  it.each([
    'old-shop',
    'shipping',
  ])('shares exactly one quota charge with the canonical path for retired slug %s', async (slug) => {
    const canonical = '/api/storefront/pay-on-delivery/eligibility';
    const host = 'usebaci.com';
    const path = `/${slug}${canonical}`;
    const init = { method: 'POST', headers: { 'x-real-ip': '192.0.2.1' } };
    const direct = new NextRequest(`https://${host}${canonical}`, init);
    for (let i = 0; i < 49; i++) await checkRateLimit(direct);
    async function dispatch() {
      const request = new NextRequest(`https://${host}${path}`, init);
      const early = await runApiSecurityStage(
        request,
        getApiSecurityContext(path, host, 'POST')
      );
      return early ?? runSlugRoutingStage(request, path, host, 'Mozilla');
    }
    expect((await dispatch())?.headers.get('x-middleware-rewrite')).toBe(
      direct.url
    );
    expect((await dispatch())?.status).toBe(429);
  });

  it('does not run storefront slug routing on a custom domain', async () => {
    await expect(
      runSlugRoutingStage(
        new NextRequest('https://shop.example/phones/iphone'),
        '/phones/iphone',
        'shop.example',
        'Mozilla'
      )
    ).resolves.toBeNull();
  });

  it('does not treat a platform checkout route as a merchant slug', async () => {
    await expect(
      runSlugRoutingStage(
        new NextRequest('https://usebaci.com/checkout'),
        '/checkout',
        'usebaci.com',
        'Mozilla'
      )
    ).resolves.toBeNull();
  });

  it('redirects retired merchant slug aliases with 301 permanent status', async () => {
    vi.mocked(resolveRetiredSlugRedirect).mockResolvedValueOnce(
      'https://new-shop.usebaci.com/smartphones/iphone-16'
    );

    const response = await runSlugRoutingStage(
      new NextRequest('https://usebaci.com/old-shop/smartphones/iphone-16'),
      '/old-shop/smartphones/iphone-16',
      'usebaci.com',
      'Mozilla'
    );

    expect(response?.status).toBe(301);
    expect(response?.headers.get('location')).toBe(
      'https://new-shop.usebaci.com/smartphones/iphone-16'
    );
  });
});
