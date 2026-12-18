import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { deriveCategoryPaginationState } from './derive-category-pagination-state';

function makeProducts(count: number): Product[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p-${index + 1}`,
    name: `Phone ${index + 1}`,
    slug: `phone-${index + 1}`,
    description: '',
    price: '₦100',
    rawPrice: 100,
    image: '',
    condition: 'New',
  })) as Product[];
}

describe('deriveCategoryPaginationState', () => {
  it('slices client-paginated products cleanly and clamps out-of-range pages', () => {
    const state = deriveCategoryPaginationState({
      filteredProducts: makeProducts(5),
      hasActiveFilters: false,
      productsArePrePaginated: false,
      safeItemsPerPage: 2,
      currentPage: 9,
    });

    expect(state.totalPages).toBe(3);
    expect(state.currentPageNumber).toBe(3);
    expect(state.pageStartIndex).toBe(4);
    expect(state.visibleProducts.map((p) => p.id)).toEqual(['p-5']);
    expect(state.visibleProductEndIndex).toBe(5);
  });

  it('uses explicit totalProductCount for pre-paginated slices without re-slicing', () => {
    const slice = makeProducts(2);
    const state = deriveCategoryPaginationState({
      filteredProducts: slice,
      hasActiveFilters: false,
      productsArePrePaginated: true,
      totalProductCount: 10,
      safeItemsPerPage: 2,
      currentPage: 2,
    });

    expect(state.paginationProductCount).toBe(10);
    expect(state.totalPages).toBe(5);
    expect(state.visibleProducts).toBe(slice);
    expect(state.visibleProductEndIndex).toBe(4);
  });
});
