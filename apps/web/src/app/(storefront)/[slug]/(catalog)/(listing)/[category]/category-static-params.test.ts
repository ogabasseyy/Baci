import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRERENDER_PLACEHOLDER_STORE_SLUG } from '@/app/(storefront)/[slug]/(catalog)/(pdp)/[category]/[productSlug]/product-static-params';
import { OGABASSEY_DOMAIN, OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';

const mockGetCachedCategories = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  getCachedCategories: (...args: unknown[]) => mockGetCachedCategories(...args),
}));

import { resolveCategoryStaticParams } from './category-static-params';

describe('resolveCategoryStaticParams', () => {
  beforeEach(() => {
    mockGetCachedCategories.mockReset();
  });

  it('returns pinned priority categories plus all active deduplicated OgaBassey categories', async () => {
    mockGetCachedCategories.mockResolvedValue([
      { slug: 'smartphones', is_active: true },
      { slug: 'laptops', is_active: true },
      { slug: 'tablets', is_active: true },
      { slug: 'accessories', is_active: true },
      { slug: 'archived-devices', is_active: false },
      { slug: '   ', is_active: true },
      { slug: 'tablets', is_active: true },
    ]);

    const params = await resolveCategoryStaticParams();

    expect(mockGetCachedCategories).toHaveBeenCalledWith(OGABASSEY_MERCHANT_ID);
    expect(params).toEqual([
      { slug: OGABASSEY_DOMAIN, category: 'smartphones' },
      { slug: OGABASSEY_DOMAIN, category: 'laptops' },
      { slug: OGABASSEY_DOMAIN, category: 'gaming-laptops' },
      { slug: OGABASSEY_DOMAIN, category: 'tablets' },
      { slug: OGABASSEY_DOMAIN, category: 'accessories' },
    ]);
  });

  it('skips unsafe category slugs', async () => {
    mockGetCachedCategories.mockResolvedValue([
      { slug: 'a'.repeat(300), is_active: true },
      { slug: 'smartwatches', is_active: true },
    ]);

    const params = await resolveCategoryStaticParams();

    expect(params).toEqual([
      { slug: OGABASSEY_DOMAIN, category: 'smartphones' },
      { slug: OGABASSEY_DOMAIN, category: 'laptops' },
      { slug: OGABASSEY_DOMAIN, category: 'gaming-laptops' },
      { slug: OGABASSEY_DOMAIN, category: 'smartwatches' },
    ]);
  });

  it('falls back to the prerender placeholder when getCachedCategories throws', async () => {
    mockGetCachedCategories.mockRejectedValue(new Error('DB unavailable'));

    const params = await resolveCategoryStaticParams();

    expect(params).toEqual([
      {
        slug: PRERENDER_PLACEHOLDER_STORE_SLUG,
        category: 'smartphones',
      },
    ]);
  });
});
