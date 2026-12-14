import { getEffectiveProductStock } from '@/lib/product-stock';

export interface SemanticStockInput {
  manage_stock?: boolean | null;
  stock?: number | null;
  stock_quantity?: number | null;
}

/**
 * Resolves the semantic candidate `stock` value:
 * - `manage_stock === false`: returns `null` (unmanaged availability,
 *   aligning with the storefront PDP null-policy where only explicit FALSE
 *   bypasses stock checks; see 20261008130001_search_price_options_null_stock_managed.sql).
 * - `manage_stock === true`, `null`, or `undefined` (managed inventory):
 *   returns `getEffectiveProductStock(row)` (finite number; `0` = out of stock).
 */
export function resolveSemanticCandidateStock(
  row: SemanticStockInput
): number | null {
  if (row.manage_stock === false) {
    return null;
  }

  return getEffectiveProductStock(row);
}

interface SemanticPolicy {
  effective_policy?: string | null;
  inventory_tracking_policy?: string | null;
}

function requiresStockCheck(policy: string | null | undefined) {
  return policy === 'serialized_strict' || policy === 'standard';
}

// An unlimited parent can still have stock-gated options. Keep its quantity
// unknown so an empty parent pool never marks every option sold out.
export function resolveSemanticInventoryTracking(
  product: SemanticPolicy & {
    manage_stock?: boolean | null;
    variants?: readonly SemanticPolicy[] | null;
  }
) {
  if (product.manage_stock !== false) return product.manage_stock;
  const parent = product.effective_policy ?? product.inventory_tracking_policy;
  if (!product.variants?.length) return requiresStockCheck(parent);
  return product.variants.some((variant) => {
    const local = variant.effective_policy ?? variant.inventory_tracking_policy;
    return requiresStockCheck(
      local == null || local === 'inherit' ? parent : local
    );
  });
}
