import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import {
  renderMissingCategoryPageContent,
  shouldUseStaticCategoryPaginationSoftNotFound,
  usesSearchParamsFreeCategoryMetadata,
} from './category-static-query-noindex';

export interface CategoryPageAvailabilityData {
  isCollection: boolean;
  isInactiveCategory?: boolean;
  category?: { id?: string | null } | null;
  products: readonly unknown[];
  productsQueryFailed?: boolean;
  categoryQueryFailed?: boolean;
}

export interface CategoryPagePaginationMetrics {
  pageStartIndex: number;
  totalPages: number;
  isOutOfRange: boolean;
}

export function shouldRenderStaticPprMissingCategory(input: {
  emitStaticQuerySeoTags: boolean;
  slug: string;
  trustedGraphics: boolean;
}): boolean {
  return shouldUseStaticCategoryPaginationSoftNotFound(input.slug, {
    enabled: input.emitStaticQuerySeoTags,
    hasSearchParamsFreeMetadata: usesSearchParamsFreeCategoryMetadata(
      input.slug
    ),
    trustedGraphics: input.trustedGraphics,
  });
}

export function isCategoryUnavailable(
  data: CategoryPageAvailabilityData
): boolean {
  if (!data.isCollection && data.isInactiveCategory) {
    return true;
  }

  return (
    !data.isCollection &&
    !data.category?.id &&
    data.products.length === 0 &&
    !data.productsQueryFailed &&
    !data.categoryQueryFailed
  );
}

export function resolveCategoryPaginationMetrics(input: {
  currentPage: number;
  perPage: number;
  productCount?: number | null;
  productIdsQueryFailed?: boolean;
  productOffset: number;
  productsArePrePaginated?: boolean;
  productSlotCount: number;
}): CategoryPagePaginationMetrics {
  const computedTotalPages = Math.max(
    1,
    Math.ceil((input.productCount ?? input.productSlotCount) / input.perPage)
  );
  const totalPages = input.productIdsQueryFailed
    ? Math.max(computedTotalPages, input.currentPage)
    : computedTotalPages;

  return {
    pageStartIndex: input.productsArePrePaginated ? 0 : input.productOffset,
    totalPages,
    isOutOfRange:
      !input.productIdsQueryFailed && input.currentPage > totalPages,
  };
}

/**
 * Resolves missing-category and invalid/out-of-range pagination outcomes.
 * Dynamic routes and curated hubs throw `notFound()` (true HTTP 404);
 * pre-flushed static OgaBassey PPR shells render hoisted `noindex, follow`
 * soft-not-found UI after headers flush.
 */
export function resolveMissingCategoryPageOutcome(input: {
  slug: string;
  useStaticPprSoftNotFound: boolean;
}): ReactNode {
  if (input.useStaticPprSoftNotFound) {
    return renderMissingCategoryPageContent(input.slug, true);
  }
  notFound();
}
