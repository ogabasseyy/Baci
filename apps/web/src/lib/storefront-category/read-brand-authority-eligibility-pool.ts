import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BRAND_AUTHORITY_ELIGIBILITY_SELECT,
  type BrandAuthorityEligibilityRow,
} from './projected-brand-authority-stock';

const POOL_RELATION = 'store.pool';
const BRAND_FILTER_METACHARACTERS = /[,().:"\\%_*]/;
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

export function getLiteralBrandFilterValue(brand: string): string {
  const value = brand.trim();
  if (!value || BRAND_FILTER_METACHARACTERS.test(value)) {
    throw new Error('Invalid brand authority filter');
  }
  return value;
}

export function buildMultiBrandParentFilter(brandValues: readonly string[]) {
  if (brandValues.length === 0) {
    throw new Error('Invalid brand authority filter');
  }
  return brandValues
    .flatMap((brand) => {
      const value = getLiteralBrandFilterValue(brand);
      return [
        `and(is_parent.eq.true,brand.ilike.${value})`,
        `and(parent_product_id.is.null,brand.ilike.${value})`,
      ];
    })
    .join(',');
}

export async function readBrandAuthorityEligibilityPool(
  client: SupabaseClient,
  merchantId: string,
  categorySlug: string,
  brandValues: readonly string[],
  maxProducts: number
): Promise<BrandAuthorityEligibilityRow[] | null> {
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
    .eq(`${POOL_RELATION}.inventory_anchor.is_inventory_anchor`, true);
  const scopedQuery =
    brandValues.length === 1
      ? query
          .or('is_parent.eq.true,parent_product_id.is.null', {
            referencedTable: POOL_RELATION,
          })
          .ilike(
            `${POOL_RELATION}.brand`,
            getLiteralBrandFilterValue(brandValues[0])
          )
      : query.or(buildMultiBrandParentFilter(brandValues), {
          referencedTable: POOL_RELATION,
        });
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
  return data?.store?.pool ?? null;
}
