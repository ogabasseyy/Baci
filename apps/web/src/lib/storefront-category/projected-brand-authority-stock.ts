import type { SupabaseClient } from '@supabase/supabase-js';
import type { RawDbProduct } from '@/lib/normalize-product';
import { PRODUCT_KEY_SPECS_RELATION_SELECT } from '@/lib/product-key-specs-select';
import {
  fetchPublicSerializedAvailabilityCounts,
  indexPublicSerializedAvailabilityCounts,
  PUBLIC_SERIALIZED_COUNTS_BATCH_SIZE,
} from '@/lib/public-serialized-availability-counts';
import { getPublicSerializedProductStock } from '@/lib/public-serialized-product-stock';
import { getEffectiveInventoryTrackingPolicy } from '@/lib/public-serialized-variant-summary';

// Same scope, hydration and semantic metadata as destination cards, without images/descriptions.
export const BRAND_AUTHORITY_ELIGIBILITY_SELECT = `
  id, name, slug, brand, price, stock, stock_quantity, manage_stock,
  is_parent, parent_product_id, category, updated_at,
  compare_at_price, condition, has_condition_offers,
  has_variants, inventory_tracking_policy,
  inventory_anchor:product_variants!product_variants_product_id_fkey(inventory_tracking_policy),
  ${PRODUCT_KEY_SPECS_RELATION_SELECT},
  categories:category_id(id, slug),
  product_categories(categories(id, slug))
`;

export interface BrandAuthorityEligibilityRow extends RawDbProduct {
  inventory_tracking_policy?: string | null;
  inventory_anchor?: { inventory_tracking_policy?: string | null }[];
  serialized_stock_hydrated?: boolean;
}

/** Eligibility only consumes stock at the product level, so variant products
 * have the same root stock as in the full hydration path. */
export async function hydrateProjectedBrandAuthorityStock(
  client: SupabaseClient,
  merchantId: string,
  products: BrandAuthorityEligibilityRow[]
): Promise<RawDbProduct[]> {
  const rows = products.map(
    ({ inventory_anchor, serialized_stock_hydrated, ...product }) => ({
      product,
      policy:
        serialized_stock_hydrated === true || product.has_variants === true
          ? ('off' as const)
          : getEffectiveInventoryTrackingPolicy(
              product.inventory_tracking_policy ?? 'off',
              inventory_anchor?.[0]?.inventory_tracking_policy
            ),
    })
  );
  const ids = rows
    .filter(({ policy }) => policy !== 'off')
    .map(({ product }) => product.id);
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += PUBLIC_SERIALIZED_COUNTS_BATCH_SIZE) {
    batches.push(ids.slice(i, i + PUBLIC_SERIALIZED_COUNTS_BATCH_SIZE));
  }
  const counts = new Map(
    (
      await Promise.all(
        batches.map(async (batch) =>
          indexPublicSerializedAvailabilityCounts(
            await fetchPublicSerializedAvailabilityCounts(
              client,
              merchantId,
              batch
            )
          )
        )
      )
    ).flatMap((batch) => [...batch])
  );

  return rows.map(({ product, policy }) =>
    policy === 'off'
      ? product
      : {
          ...product,
          ...getPublicSerializedProductStock({
            inventoryTrackingPolicy: policy,
            publicAvailableUnits: counts.get(`${product.id}:null`) ?? 0,
          }),
        }
  );
}
