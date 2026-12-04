import { beforeEach, describe, expect, it, vi } from 'vitest';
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
      { slug: 'ogabassey', category: 'smartphones' },
      { slug: OGABASSEY_DOMAIN, category: 'laptops' },
      { slug: 'ogabassey', category: 'laptops' },
      { slug: OGABASSEY_DOMAIN, category: 'gaming-laptops' },
      { slug: 'ogabassey', category: 'gaming-laptops' },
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
      { slug: 'ogabassey', category: 'smartphones' },
      { slug: OGABASSEY_DOMAIN, category: 'laptops' },
      { slug: 'ogabassey', category: 'laptops' },
      { slug: OGABASSEY_DOMAIN, category: 'gaming-laptops' },
      { slug: 'ogabassey', category: 'gaming-laptops' },
      { slug: OGABASSEY_DOMAIN, category: 'smartwatches' },
    ]);
  });

  it('keeps monitored hrefs prerendered if the wider catalog lookup fails', async () => {
    mockGetCachedCategories.mockRejectedValue(new Error('DB unavailable'));

    const params = await resolveCategoryStaticParams();

    expect(params).toContainEqual({
      slug: OGABASSEY_DOMAIN,
      category: 'smartphones',
    });
    expect(params).toContainEqual({
      slug: 'ogabassey',
      category: 'smartphones',
    });
  });
});
