export function isProductStockManaged(
  product: Record<string, unknown>
): boolean {
  const policy = product.effective_policy ?? product.inventory_tracking_policy;
  if (policy === 'serialized_then_unlimited') return false;
  return policy === 'serialized_strict' || product.manage_stock !== false;
}
