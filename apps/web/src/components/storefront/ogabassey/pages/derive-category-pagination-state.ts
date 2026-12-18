import type { Product } from '../types';

/** Compute pagination bounds and visible slice across client- and server-paginated product lists. */
export function deriveCategoryPaginationState({
  filteredProducts,
  hasActiveFilters,
  productsArePrePaginated,
  totalProductCount,
  safeItemsPerPage,
  currentPage,
}: {
  filteredProducts: Product[];
  hasActiveFilters: boolean;
  productsArePrePaginated: boolean;
  totalProductCount?: number;
  safeItemsPerPage: number;
  currentPage: number;
}) {
  const explicitTotalProductCount =
    productsArePrePaginated &&
    typeof totalProductCount === 'number' &&
    Number.isInteger(totalProductCount) &&
    totalProductCount > filteredProducts.length
      ? totalProductCount
      : null;
  const usesPrePaginatedProducts =
    !hasActiveFilters && explicitTotalProductCount !== null;
  const paginationProductCount = usesPrePaginatedProducts
    ? explicitTotalProductCount
    : filteredProducts.length;
  const totalPages = Math.max(
    1,
    Math.ceil(paginationProductCount / safeItemsPerPage)
  );
  const currentPageNumber = hasActiveFilters
    ? 1
    : Math.min(Math.max(currentPage, 1), totalPages);
  const pageStartIndex = (currentPageNumber - 1) * safeItemsPerPage;
  const pageEndIndex = pageStartIndex + safeItemsPerPage;
  const visibleProducts = hasActiveFilters
    ? filteredProducts
    : usesPrePaginatedProducts
      ? filteredProducts
      : filteredProducts.slice(pageStartIndex, pageEndIndex);

  return {
    paginationProductCount,
    totalPages,
    currentPageNumber,
    pageStartIndex,
    visibleProducts,
    hasKnownProducts: paginationProductCount > 0,
    hasVisibleProducts: visibleProducts.length > 0,
    visibleProductEndIndex: usesPrePaginatedProducts
      ? Math.min(pageStartIndex + visibleProducts.length, paginationProductCount)
      : Math.min(pageEndIndex, paginationProductCount),
  };
}
