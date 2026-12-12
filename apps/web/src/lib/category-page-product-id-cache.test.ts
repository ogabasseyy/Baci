import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockLimit, mockOrder, mockSelect } = vi.hoisted(() => ({
  mockLimit: vi.fn(),
  mockOrder: vi.fn(),
  mockSelect: vi.fn(),
}));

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
      or: () => query,
      order: (...args: unknown[]) => {
        mockOrder(...args);
        return query;
      },
      limit: (...args: unknown[]) => mockLimit(...args),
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
});
