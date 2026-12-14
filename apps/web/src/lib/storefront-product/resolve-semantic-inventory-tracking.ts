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
