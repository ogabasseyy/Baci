import { describe, expect, it } from 'vitest';
import type { StorefrontSitemapContext } from './sitemap-data';
import {
  createEq,
  mockBuildCommercialSupportDiscoveryLinks,
  mockCategoriesQuery,
  mockGetCachedCategoryPageData,
  mockMaintainedManifest,
  registerSitemapDataTests,
  sitemapData,
} from './sitemap-data.test-setup';

describe('createCommercialSitemapResponse', () => {
  registerSitemapDataTests();

  it.each([
    false,
    true,
  ])('preserves price guides and only disables caching on lookup failure (failure %s)', async (failure) => {
    const { createCommercialSitemapResponse } = await import(
      './create-commercial-sitemap-response'
    );
    mockCategoriesQuery([{ slug: 'audio', updated_at: null }]);
    mockGetCachedCategoryPageData.mockResolvedValue({
      isCollection: false,
      fallbackName: 'Audio',
      products: [],
    });
    const storeUrl = 'https://ogabassey.com';
    const guide = `${storeUrl}/audio/best-under/under-50k`;
    const comparison = `${storeUrl}/audio/compare/a-vs-b`;
    mockBuildCommercialSupportDiscoveryLinks.mockReturnValue([
      { href: guide, label: 'Under 50k' },
      { href: comparison, label: 'A vs B' },
    ]);
    mockMaintainedManifest.mockImplementation(async ({ onUnavailable }) => {
      if (failure) onUnavailable();
      return new Set<string>();
    });
    const response = await createCommercialSitemapResponse({
      merchant: {
        id: 'merchant-1',
        slug: 'ogabassey',
        is_published: true,
        payout_currency: 'NGN',
      },
      storeUrl,
      supabase: {
        from: (table: string) => ({ select: () => ({ eq: createEq(table) }) }),
      },
    } as unknown as StorefrontSitemapContext);
    const xml = await response.text();
    expect(response.status).toBe(200);
    expect(xml).toContain(guide);
    expect(xml).not.toContain(comparison);
    const normal = sitemapData.createSitemapResponse([], 'merchant-1').headers;
    for (const name of [
      'cache-control',
      'cdn-cache-control',
      'vercel-cdn-cache-control',
    ]) {
      expect(normal.get(name)).toContain('public');
      expect(response.headers.get(name)).toBe(
        failure ? 'no-store' : normal.get(name)
      );
    }
    expect(response.headers.get('vercel-cache-tag')).toBe(
      normal.get('vercel-cache-tag')
    );
  });
});
