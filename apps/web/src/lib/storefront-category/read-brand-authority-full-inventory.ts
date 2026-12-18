import type { SupabaseClient } from '@supabase/supabase-js';
import { hydrateAndSanitizePublicProducts } from '@/lib/hydrate-public-products';
import type { RawDbProduct } from '@/lib/normalize-product';
import {
  prepareStorefrontSingleAttemptQuery,
  type StorefrontSingleAttemptQuery,
} from '@/lib/prepare-storefront-single-attempt-query';
import { PRODUCT_KEY_SPECS_RELATION_SELECT } from '@/lib/product-key-specs-select';
import { generateSlug } from '@/lib/seo-utils';
import { isBrandAuthorityProductInStock } from '@/lib/storefront-category/brand-authority-stock-filter';
import { buildBrandAuthorityProductFilter } from './build-brand-authority-product-filter';
import { readBrandAuthorityEligibilityPool } from './read-brand-authority-eligibility-pool';

export const BRAND_AUTHORITY_MAX_QUERY_PAGES = 20;
/** Complete-pool ceiling shared by optional PDP and article enrichment. */
export const OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS = 300;
export const BRAND_AUTHORITY_QUERY_PAGE_SIZE = 100;
export const BRAND_AUTHORITY_PRODUCTS_SELECT = `
  id, name, slug, description, images, category, brand, price,
  compare_at_price, condition, stock, stock_quantity, manage_stock,
  is_parent, parent_product_id, ${PRODUCT_KEY_SPECS_RELATION_SELECT},
  has_variants, has_condition_offers, updated_at,
  categories:category_id(id, name, slug),
  product_categories(categories(id, name, slug))
`;

export function matchesBrandAuthorityCategory(
  product: RawDbProduct,
  categorySlug: string
): boolean {
  const targetSlug = generateSlug(categorySlug);

  if (
    Array.isArray(product.product_categories) &&
    product.product_categories.some((entry) => {
      const slug = entry?.categories?.slug;
      return (
        slug === categorySlug ||
        (slug ? generateSlug(slug) === targetSlug : false)
      );
    })
  ) {
    return true;
  }

  const directCategories = Array.isArray(product.categories)
    ? product.categories
    : product.categories
      ? [product.categories]
      : [];
  if (
    directCategories.some((cat) => {
      const slug = cat?.slug;
      return (
        slug === categorySlug ||
        (slug ? generateSlug(slug) === targetSlug : false)
      );
    })
  ) {
    return true;
  }

  if (
    typeof product.category === 'string' &&
    product.category.trim().length > 0 &&
    generateSlug(product.category) === targetSlug
  ) {
    return true;
  }

  return false;
}

function toSingleAttemptQuery<T>(
  query: StorefrontSingleAttemptQuery<T>,
  signal?: AbortSignal
): PromiseLike<T> {
  if (signal) {
    return prepareStorefrontSingleAttemptQuery(query, signal);
  }
  return typeof query.retry === 'function' ? query.retry(false) : query;
}

async function hydrateMatchedIdsByPrimaryKey(
  supabase: SupabaseClient,
  merchantId: string,
  categorySlug: string,
  orderedIds: readonly string[],
  signal?: AbortSignal
): Promise<RawDbProduct[]> {
  const productSelect: string = BRAND_AUTHORITY_PRODUCTS_SELECT;
  const fetchedById = new Map<string, RawDbProduct>();

  for (let i = 0; i < orderedIds.length; i += BRAND_AUTHORITY_QUERY_PAGE_SIZE) {
    signal?.throwIfAborted();
    const chunkIds = orderedIds.slice(i, i + BRAND_AUTHORITY_QUERY_PAGE_SIZE);
    const pkQuery = supabase
      .from('products')
      .select(productSelect)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .in('id', chunkIds);
    const { data, error } = await toSingleAttemptQuery(pkQuery, signal);

    if (error) {
      throw error;
    }

    for (const row of (data ?? []) as unknown as RawDbProduct[]) {
      if (typeof row?.id === 'string') {
        fetchedById.set(row.id, row);
      }
    }
  }

  const matchingProducts = orderedIds
    .map((id) => fetchedById.get(id))
    .filter(
      (product): product is RawDbProduct =>
        product !== undefined &&
        matchesBrandAuthorityCategory(product, categorySlug)
    );

  if (matchingProducts.length === 0) {
    return [];
  }

  signal?.throwIfAborted();
  const hydratedProducts = await hydrateAndSanitizePublicProducts(
    supabase,
    merchantId,
    matchingProducts
  );
  return hydratedProducts.filter(isBrandAuthorityProductInStock);
}

/**
 * Reads full brand-authority inventory via the indexed pool RPC + bounded PK
 * hydration when <= 300 rows match, falling back to paginated scans only when
 * the pool is truncated or the RPC is unavailable.
 */
export async function readBrandAuthorityFullInventory(
  supabase: SupabaseClient,
  merchantId: string,
  categorySlug: string,
  brandValues: readonly string[],
  signal?: AbortSignal
): Promise<RawDbProduct[]> {
  const { parentFilter, singleBrand } =
    buildBrandAuthorityProductFilter(brandValues);

  if (typeof supabase.rpc === 'function') {
    const pool = await readBrandAuthorityEligibilityPool(
      supabase,
      merchantId,
      categorySlug,
      brandValues,
      OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS,
      { fallbackOnMissingRpc: false, signal }
    );
    signal?.throwIfAborted();

    if (pool === null) {
      return [];
    }

    if (
      pool !== undefined &&
      !pool.truncated &&
      pool.products.length <= OPTIONAL_AUTHORITY_INVENTORY_MAX_PRODUCTS
    ) {
      const seenIds = new Set<string>();
      const orderedIds: string[] = [];
      for (const product of pool.products) {
        if (
          typeof product?.id === 'string' &&
          product.id.length > 0 &&
          !seenIds.has(product.id)
        ) {
          seenIds.add(product.id);
          orderedIds.push(product.id);
        }
      }
      if (orderedIds.length === 0) {
        return [];
      }
      return hydrateMatchedIdsByPrimaryKey(
        supabase,
        merchantId,
        categorySlug,
        orderedIds,
        signal
      );
    }
  }

  const productSelect: string = BRAND_AUTHORITY_PRODUCTS_SELECT;
  const inStockProducts: RawDbProduct[] = [];
  let from = 0;

  for (let page = 0; page < BRAND_AUTHORITY_MAX_QUERY_PAGES; page++) {
    signal?.throwIfAborted();
    const baseQuery = supabase
      .from('products')
      .select(productSelect)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .or(parentFilter);
    const brandQuery = singleBrand
      ? baseQuery.ilike('brand', singleBrand)
      : baseQuery;
    const pagedQuery = brandQuery
      .order('updated_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + BRAND_AUTHORITY_QUERY_PAGE_SIZE - 1);
    const { data, error } = await toSingleAttemptQuery(pagedQuery, signal);

    if (error) {
      throw error;
    }

    const rawProducts = (data ?? []) as unknown as RawDbProduct[];

    if (
      page + 1 >= BRAND_AUTHORITY_MAX_QUERY_PAGES &&
      rawProducts.length === BRAND_AUTHORITY_QUERY_PAGE_SIZE
    ) {
      throw new Error(
        'Brand authority inventory scan exceeded maximum page ceiling'
      );
    }

    const matchingProducts = rawProducts.filter((product) =>
      matchesBrandAuthorityCategory(product, categorySlug)
    );

    if (matchingProducts.length > 0) {
      const hydratedProducts = await hydrateAndSanitizePublicProducts(
        supabase,
        merchantId,
        matchingProducts
      );
      inStockProducts.push(
        ...hydratedProducts.filter(isBrandAuthorityProductInStock)
      );
    }

    if (rawProducts.length < BRAND_AUTHORITY_QUERY_PAGE_SIZE) {
      break;
    }
    from += BRAND_AUTHORITY_QUERY_PAGE_SIZE;
  }

  return inStockProducts;
}
