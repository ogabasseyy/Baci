import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockLimit, mockOr, mockOrder, mockRange, mockSelect } = vi.hoisted(
  () => ({
    mockLimit: vi.fn(),
    mockOr: vi.fn(),
    mockOrder: vi.fn(),
    mockRange: vi.fn(),
    mockSelect: vi.fn(),
  })
);

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock('@/lib/public-supabase-client', () => ({
  getPublicSupabaseClient: () => {
    const query = {
      select: (...args: unknown[]) => {
        mockSelect(...args);
        return query;
      },
      eq: () => query,
      in: () => query,
      not: () => query,
      or: (...args: unknown[]) => {
        mockOr(...args);
        return query;
      },
      order: (...args: unknown[]) => {
        mockOrder(...args);
        return query;
      },
      limit: (...args: unknown[]) => mockLimit(...args),
      range: (...args: unknown[]) => mockRange(...args),
    };
    return { from: () => query };
  },
}));

import { categoryPageProductIdCache } from './category-page-product-id-cache';

const source = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    'category-page-product-id-cache.ts'
  ),
  'utf8'
);

describe('category page product ID cache', () => {
  it('exposes one cohesive primary cache API', () => {
    expect(Object.keys(categoryPageProductIdCache).sort()).toEqual([
      'fetchProductIdWindow',
      'getLegacyProductIds',
      'getLegacyProductTotalCount',
      'getProductIds',
      'getProductTotalCount',
    ]);
    for (const method of Object.values(categoryPageProductIdCache)) {
      expect(method).toBeTypeOf('function');
    }
    expect(source).toContain('export const categoryPageProductIdCache = {');
    expect(source).not.toMatch(/export async function getCached/);
    expect(source).not.toContain(
      'export async function fetchCategoryPageProductIdWindow'
    );
  });

  it('keeps canonical readers remote and legacy readers local', () => {
    expect(source).toContain('function getCachedCategoryPageProductIds');
    expect(source).toContain('RemotelyCachedCategoryPageProductScope');
    expect(source).toContain("'use cache: remote';");
    expect(source).toContain('function getCachedLegacyCategoryPageProductIds');
    expect(source).toContain("'use cache';");
    expect(source).toContain(
      'function getCachedLegacyCategoryPageProductTotalCount'
    );
    expect(source).toContain('getCategoryPageDataCacheTag(merchantId)');
    expect(source).toContain('CATEGORY_PAGE_PRODUCT_ID_CAP');
  });

  describe('best-sellers collection ordering', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockLimit.mockResolvedValue({
        data: [{ id: 'prod-1' }, { id: 'prod-2' }],
        error: null,
      });
    });

    it('orders best-sellers by existing products.average_rating rather than non-existent rating', async () => {
      const ids = await categoryPageProductIdCache.getProductIds({
        merchantId: 'merchant-1',
        scope: { kind: 'collection', collectionSlug: 'best-sellers' },
      });

      expect(ids).toEqual(['prod-1', 'prod-2']);
      expect(mockOrder).toHaveBeenNthCalledWith(1, 'average_rating', {
        ascending: false,
      });
      expect(mockOrder).toHaveBeenNthCalledWith(2, 'id', { ascending: true });
      expect(mockOrder).not.toHaveBeenCalledWith('rating', expect.anything());
    });
  });

  describe('legacy category wildcard protection', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mockLimit.mockResolvedValue({
        data: [{ id: 'prod-1' }],
        error: null,
      });
      mockRange.mockResolvedValue({
        data: [{ id: 'prod-1' }],
        error: null,
      });
    });

    it.each([
      '*',
      '***',
      '%',
      '_',
      '(),.%*',
    ])('returns empty results without querying Supabase for wildcard-only category %j', async (wildcard) => {
      const ids = await categoryPageProductIdCache.getLegacyProductIds({
        merchantId: 'merchant-1',
        scope: { kind: 'legacy', categoryName: wildcard },
      });
      const count = await categoryPageProductIdCache.getLegacyProductTotalCount(
        {
          merchantId: 'merchant-1',
          scope: { kind: 'legacy', categoryName: wildcard },
        }
      );
      const windowIds = await categoryPageProductIdCache.fetchProductIdWindow({
        merchantId: 'merchant-1',
        scope: { kind: 'legacy', categoryName: wildcard },
        from: 0,
        to: 19,
      });

      expect(ids).toEqual([]);
      expect(count).toBe(0);
      expect(windowIds).toEqual([]);
      expect(mockSelect).not.toHaveBeenCalled();
      expect(mockOr).not.toHaveBeenCalled();
    });

    it('double-quotes PostgREST .or() terms while escaping literal SQL wildcards in legacy category names', async () => {
      const ids = await categoryPageProductIdCache.getLegacyProductIds({
        merchantId: 'merchant-1',
        scope: { kind: 'legacy', categoryName: '*100% Cotton_Wear()' },
      });

      expect(ids).toEqual(['prod-1']);
      expect(mockOr).toHaveBeenCalledWith(
        'category.ilike."%100\\\\% Cotton\\\\_Wear()%",brand.ilike."%100\\\\% Cotton\\\\_Wear()%",name.ilike."%100\\\\% Cotton\\\\_Wear()%"'
      );
    });
  });
});
