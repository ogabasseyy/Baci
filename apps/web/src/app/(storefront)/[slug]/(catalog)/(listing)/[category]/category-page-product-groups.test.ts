import { describe, expect, it } from 'vitest';
import type { getCachedCategoryPageData } from '@/lib/cached-data';
import type { RawDbProduct } from '@/lib/normalize-product';
import { resolveCategoryPageProductGroups } from './category-page-product-groups';

type CategoryPageData = Awaited<ReturnType<typeof getCachedCategoryPageData>>;

function makeRawProduct(id: string, name: string): RawDbProduct {
  return {
    id,
    name,
    slug: id,
    price: 50000,
    description: `${name} details`,
    images: ['https://cdn.example.com/item.jpg'],
    category: 'Smartphones',
    brand: 'Acme',
    condition: 'new',
    stock: 3,
    manage_stock: true,
  } as unknown as RawDbProduct;
}

describe('resolveCategoryPageProductGroups', () => {
  it('slices product slots for collection schema and falls back to slots when products query fails', () => {
    const first = makeRawProduct('p1', 'Phone 1');
    const second = makeRawProduct('p2', 'Phone 2');
    const data = {
      isCollection: false,
      products: [],
      productsArePrePaginated: false,
      productsQueryFailed: true,
      productIdsQueryFailed: false,
    } as unknown as CategoryPageData;

    const groups = resolveCategoryPageProductGroups({
      category: 'smartphones',
      country: 'NG',
      data,
      pageStartIndex: 1,
      perPage: 1,
      productSlots: [first, second],
    });

    expect(groups.categoryPageProducts.map((item) => item.id)).toEqual(['p2']);
    expect(groups.collectionSchemaProducts.map((item) => item.id)).toEqual([
      'p2',
    ]);
    expect(groups.hubNormalizedProducts).toEqual([]);
    expect(groups.productsArePrePaginated).toBe(true);
  });

  it('uses explicit hubProducts when provided and preserves normalized products', () => {
    const listed = makeRawProduct('p1', 'Phone 1');
    const hubOnly = makeRawProduct('p-hub', 'Hub Phone');
    const data = {
      isCollection: false,
      products: [listed],
      productsArePrePaginated: true,
      productsQueryFailed: false,
      productIdsQueryFailed: false,
    } as unknown as CategoryPageData;

    const groups = resolveCategoryPageProductGroups({
      category: 'smartphones',
      country: 'US',
      data,
      hubProducts: [hubOnly],
      pageStartIndex: 0,
      perPage: 12,
      productSlots: [listed],
    });

    expect(groups.categoryPageProducts.map((item) => item.id)).toEqual(['p1']);
    expect(groups.hubNormalizedProducts.map((item) => item.id)).toEqual([
      'p-hub',
    ]);
    expect(groups.productsArePrePaginated).toBe(true);
  });
});
