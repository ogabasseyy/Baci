import type { SupabaseClient } from '@supabase/supabase-js';
import { buildBrandAuthorityProductFilter } from './build-brand-authority-product-filter';
import {
  BRAND_AUTHORITY_ELIGIBILITY_SELECT,
  type BrandAuthorityEligibilityRow,
} from './projected-brand-authority-stock';

const POOL_RELATION = 'store.pool';
const BRAND_AUTHORITY_RPC_MAX_BRANDS = 25;
// Use the active category as the root so PostgREST reads its published
// merchant's brand pool only when the category exists. Product category
// membership may come from a legacy label or either of the category joins.
// The relationship hints match the foreign keys in the baseline schema.
const CATEGORY_POOL_SELECT: string = `id,
  store:merchants!categories_merchant_id_fkey(
    pool:products!products_merchant_id_fkey(${BRAND_AUTHORITY_ELIGIBILITY_SELECT})
  )`;

interface BrandAuthorityCategoryPoolRow {
  store?: { pool: BrandAuthorityEligibilityRow[] } | null;
}

export interface BrandAuthorityEligibilityPoolResult {
  products: BrandAuthorityEligibilityRow[];
  truncated: boolean;
}

function isMissingBrandAuthorityPoolRpcError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = Reflect.get(error, 'code');
  return code === 'PGRST202' || code === '42883';
}

async function readBrandAuthorityEligibilityPoolFallback(
  client: SupabaseClient,
  merchantId: string,
  categorySlug: string,
  brandValues: readonly string[],
  maxProducts: number
): Promise<BrandAuthorityEligibilityPoolResult | null> {
  const { parentFilter, singleBrand } =
    buildBrandAuthorityProductFilter(brandValues);
  const query = client
    .from('categories')
    .select(CATEGORY_POOL_SELECT)
    .eq('merchant_id', merchantId)
    .eq('slug', categorySlug)
    // The categories_public_read policy already excludes NULL and false.
    .eq('is_active', true)
    .eq(`${POOL_RELATION}.merchant_id`, merchantId)
    .eq(`${POOL_RELATION}.status`, 'active')
    .eq(`${POOL_RELATION}.inventory_anchor.merchant_id`, merchantId)
    .eq(`${POOL_RELATION}.inventory_anchor.is_inventory_anchor`, true)
    .or(parentFilter, { referencedTable: POOL_RELATION });
  const scopedQuery = singleBrand
    ? query.ilike(`${POOL_RELATION}.brand`, singleBrand)
    : query;
  const poolQuery = scopedQuery
    .order('updated_at', { referencedTable: POOL_RELATION, ascending: false })
    .order('id', { referencedTable: POOL_RELATION, ascending: true })
    // The extra row proves an oversized pool without an exact COUNT.
    .range(0, maxProducts, { referencedTable: POOL_RELATION })
    .maybeSingle()
    .overrideTypes<BrandAuthorityCategoryPoolRow, { merge: false }>();
  // Catalog spec rows are sparse. Send present fields only and keep the
  // request within the caller's single attempt and deadline.
  const { data, error } = await poolQuery.stripNulls().retry(false);
  if (error) throw error;
  const rows = data?.store?.pool;
  if (!rows) return null;
  return {
    products: rows,
    truncated: rows.length > maxProducts,
  };
}

export interface ReadBrandAuthorityEligibilityPoolOptions {
  fallbackOnMissingRpc?: boolean;
  signal?: AbortSignal;
}

export async function readBrandAuthorityEligibilityPool(
  client: SupabaseClient,
  merchantId: string,
  categorySlug: string,
  brandValues: readonly string[],
  maxProducts: number
): Promise<BrandAuthorityEligibilityPoolResult | null>;
export async function readBrandAuthorityEligibilityPool(
  client: SupabaseClient,
  merchantId: string,
  categorySlug: string,
  brandValues: readonly string[],
  maxProducts: number,
  options: ReadBrandAuthorityEligibilityPoolOptions & {
    fallbackOnMissingRpc: false;
  }
): Promise<BrandAuthorityEligibilityPoolResult | null | undefined>;
export async function readBrandAuthorityEligibilityPool(
  client: SupabaseClient,
  merchantId: string,
  categorySlug: string,
  brandValues: readonly string[],
  maxProducts: number,
  options?: ReadBrandAuthorityEligibilityPoolOptions
): Promise<BrandAuthorityEligibilityPoolResult | null | undefined> {
  const fallbackOnMissingRpc = options?.fallbackOnMissingRpc ?? true;
  options?.signal?.throwIfAborted();
  buildBrandAuthorityProductFilter(brandValues);
  const normalizedBrands = brandValues.map((brand) => brand.trim());
  const uniqueNormalizedBrandCount = new Set(
    normalizedBrands.map((brand) => brand.toLowerCase())
  ).size;

  if (
    typeof client.rpc !== 'function' ||
    uniqueNormalizedBrandCount > BRAND_AUTHORITY_RPC_MAX_BRANDS
  ) {
    if (!fallbackOnMissingRpc) {
      return undefined;
    }
    return readBrandAuthorityEligibilityPoolFallback(
      client,
      merchantId,
      categorySlug,
      brandValues,
      maxProducts
    );
  }

  const rpcQuery = client.rpc('get_storefront_brand_authority_pool_v1', {
    p_merchant_id: merchantId,
    p_category_slug: categorySlug,
    p_brands: normalizedBrands,
    p_max_products: maxProducts,
  });
  const abortableQuery =
    options?.signal && typeof rpcQuery.abortSignal === 'function'
      ? rpcQuery.abortSignal(options.signal)
      : rpcQuery;
  const singleAttemptQuery =
    typeof abortableQuery.retry === 'function'
      ? abortableQuery.retry(false)
      : abortableQuery;
  const { data, error } = await singleAttemptQuery;
  options?.signal?.throwIfAborted();

  if (error) {
    if (isMissingBrandAuthorityPoolRpcError(error)) {
      if (!fallbackOnMissingRpc) {
        return undefined;
      }
      return readBrandAuthorityEligibilityPoolFallback(
        client,
        merchantId,
        categorySlug,
        brandValues,
        maxProducts
      );
    }
    throw error;
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid brand authority pool response');
  }
  const categoryAvailable = Reflect.get(data, 'categoryAvailable');
  const truncated = Reflect.get(data, 'truncated');
  const products = Reflect.get(data, 'products');
  if (categoryAvailable === false) {
    return null;
  }
  if (
    categoryAvailable !== true ||
    !Array.isArray(products) ||
    (truncated !== undefined && typeof truncated !== 'boolean')
  ) {
    throw new Error('Invalid brand authority pool response');
  }

  return {
    products: products as BrandAuthorityEligibilityRow[],
    truncated:
      typeof truncated === 'boolean'
        ? truncated
        : products.length > maxProducts,
  };
}
