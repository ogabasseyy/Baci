import { describe, expect, it } from '@jest/globals';
import type { Product } from '@/types/product';
import { buildCategoryFeedItems } from './build-category-feed-items';

function makeProduct(index: number): Product {
  return {
    id: `prod-${index}`,
    name: `Product ${index}`,
    slug: `product-${index}`,
    price: 5000,
    image: '',
    images: [],
  };
}

describe('buildCategoryFeedItems', () => {
  it('returns an empty list when there are no products', () => {
    expect(buildCategoryFeedItems([], true, 'phones')).toEqual([]);
  });

  it('omits the category MPU when includeCategoryMpu is false', () => {
    const products = [makeProduct(1), makeProduct(2)];
    expect(buildCategoryFeedItems(products, false, 'phones')).toEqual([
      { kind: 'product', id: 'prod-1', product: products[0], columnIndex: 0 },
      { kind: 'product', id: 'prod-2', product: products[1], columnIndex: 1 },
    ]);
  });

  it('appends the category MPU after the last product when a category has fewer than 6 products', () => {
    const products = [makeProduct(1), makeProduct(2)];
    expect(buildCategoryFeedItems(products, true, 'tablets')).toEqual([
      { kind: 'product', id: 'prod-1', product: products[0], columnIndex: 0 },
      { kind: 'product', id: 'prod-2', product: products[1], columnIndex: 1 },
      { kind: 'category-mpu', id: 'category-mpu-tablets' },
    ]);
  });

  it('inserts the category MPU after 6 products and preserves column indices', () => {
    const products = Array.from({ length: 8 }, (_, idx) =>
      makeProduct(idx + 1)
    );
    const result = buildCategoryFeedItems(products, true, 'phones');

    expect(result).toHaveLength(9);
    expect(result[6]).toEqual({
      kind: 'category-mpu',
      id: 'category-mpu-phones',
    });
    expect(result[7]).toEqual({
      kind: 'product',
      id: 'prod-7',
      product: products[6],
      columnIndex: 0,
    });
    expect(result[8]).toEqual({
      kind: 'product',
      id: 'prod-8',
      product: products[7],
      columnIndex: 1,
    });
  });
});
