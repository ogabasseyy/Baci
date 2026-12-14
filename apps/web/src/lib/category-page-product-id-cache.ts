import { cacheLife, cacheTag } from 'next/cache';
import { getCategoryPageDataCacheTag } from '@/lib/category-page-cache-tags';
import {
  buildCategoryPageProductIdsQuery,
  extractCategoryPageProductIds,
  sanitizeLegacyCategorySearchTerm,
} from '@/lib/category-page-product-ids-query';
import { getPublicSupabaseClient } from '@/lib/public-supabase-client';

export type SpecialCollectionSlug =
  | 'new-arrivals'
  | 'best-sellers'
  | 'on-sale'
  | 'featured';

export type CachedCategoryPageProductScope =
  | { categoryId: string; categoryIds: string[]; kind: 'category' }
  | { collectionSlug: SpecialCollectionSlug; kind: 'collection' }
  | { categoryName: string; kind: 'legacy' }
  | { kind: 'none' };

export const CATEGORY_PAGE_PRODUCT_ID_CAP = 2000;

export interface CategoryPageProductFilters {
  graphics?: string[];
}

type RemotelyCachedCategoryPageProductScope = Exclude<
  CachedCategoryPageProductScope,
  { kind: 'legacy' }
>;

export {
  MAX_CATEGORY_GRAPHICS_VALUE_LENGTH,
  normalizeCategoryGraphicsValue,
} from './category-page-graphics-query';

/**
 * Remote canonical IDs/counts use merchant-scoped category tags so product or
 * category mutations propagate without evicting other merchants' entries.
 */
async function getCachedCategoryPageProductIds({
  filters,
  merchantId,
  scope,
}: {
  filters?: CategoryPageProductFilters;
  merchantId: string;
  scope: RemotelyCachedCategoryPageProductScope;
}): Promise<string[]> {
  'use cache: remote';
  cacheLife('storefront-page');
  cacheTag(
    getCategoryPageDataCacheTag(merchantId),
    'products',
    'categories',
    `products-${merchantId}`,
    `categories-${merchantId}`
  );

  if (scope.kind === 'none') return [];

  const { data, error } = await buildCategoryPageProductIdsQuery(
    getPublicSupabaseClient(),
    merchantId,
    scope,
    undefined,
    filters
  ).limit(CATEGORY_PAGE_PRODUCT_ID_CAP);
  if (error) throw error;
  return extractCategoryPageProductIds(data);
}

async function getCachedLegacyCategoryPageProductIds({
  filters,
  merchantId,
  scope,
}: {
  filters?: CategoryPageProductFilters;
  merchantId: string;
  scope: Extract<CachedCategoryPageProductScope, { kind: 'legacy' }>;
}): Promise<string[]> {
  'use cache';
  cacheLife('storefront-page');
  cacheTag(
    getCategoryPageDataCacheTag(merchantId),
    'products',
    'categories',
    `products-${merchantId}`,
    `categories-${merchantId}`
  );

  if (!sanitizeLegacyCategorySearchTerm(scope.categoryName)) {
    return [];
  }

  const { data, error } = await buildCategoryPageProductIdsQuery(
    getPublicSupabaseClient(),
    merchantId,
    scope,
    undefined,
    filters
  ).limit(CATEGORY_PAGE_PRODUCT_ID_CAP);
  if (error) throw error;
  return extractCategoryPageProductIds(data);
}

async function getCachedCategoryPageProductTotalCount({
  filters,
  merchantId,
  scope,
}: {
  filters?: CategoryPageProductFilters;
  merchantId: string;
  scope: RemotelyCachedCategoryPageProductScope;
}): Promise<number> {
  'use cache: remote';
  cacheLife('storefront-page');
  cacheTag(
    getCategoryPageDataCacheTag(merchantId),
    'products',
    'categories',
    `products-${merchantId}`,
    `categories-${merchantId}`
  );

  if (scope.kind === 'none') return 0;

  const { count, error } = await buildCategoryPageProductIdsQuery(
    getPublicSupabaseClient(),
    merchantId,
    scope,
    { count: 'exact', head: true },
    filters
  );
  if (error) throw error;
  return count ?? 0;
}

async function getCachedLegacyCategoryPageProductTotalCount({
  filters,
  merchantId,
  scope,
}: {
  filters?: CategoryPageProductFilters;
  merchantId: string;
  scope: Extract<CachedCategoryPageProductScope, { kind: 'legacy' }>;
}): Promise<number> {
  'use cache';
  cacheLife('storefront-page');
  cacheTag(
    getCategoryPageDataCacheTag(merchantId),
    'products',
    'categories',
    `products-${merchantId}`,
    `categories-${merchantId}`
  );

  if (!sanitizeLegacyCategorySearchTerm(scope.categoryName)) {
    return 0;
  }

  const { count, error } = await buildCategoryPageProductIdsQuery(
    getPublicSupabaseClient(),
    merchantId,
    scope,
    { count: 'exact', head: true },
    filters
  );
  if (error) throw error;
  return count ?? 0;
}

async function fetchCategoryPageProductIdWindow({
  filters,
  from,
  merchantId,
  scope,
  to,
}: {
  filters?: CategoryPageProductFilters;
  from: number;
  merchantId: string;
  scope: CachedCategoryPageProductScope;
  to: number;
}): Promise<string[]> {
  if (
    scope.kind === 'none' ||
    (scope.kind === 'legacy' &&
      !sanitizeLegacyCategorySearchTerm(scope.categoryName))
  ) {
    return [];
  }

  const { data, error } = await buildCategoryPageProductIdsQuery(
    getPublicSupabaseClient(),
    merchantId,
    scope,
    undefined,
    filters
  ).range(from, to);
  if (error) throw error;
  return extractCategoryPageProductIds(data);
}

export const categoryPageProductIdCache = {
  fetchProductIdWindow: fetchCategoryPageProductIdWindow,
  getLegacyProductIds: getCachedLegacyCategoryPageProductIds,
  getLegacyProductTotalCount: getCachedLegacyCategoryPageProductTotalCount,
  getProductIds: getCachedCategoryPageProductIds,
  getProductTotalCount: getCachedCategoryPageProductTotalCount,
};
