export function isProductStockManaged(product: {
  manage_stock?: unknown;
  effective_policy?: unknown;
  inventory_tracking_policy?: unknown;
}): boolean {
  const policy = product.effective_policy ?? product.inventory_tracking_policy;
  if (policy === 'serialized_then_unlimited') return false;
  if (policy === 'serialized_strict') return true;
  // Explicit legacy null means unmanaged, just like the storefront. A
  // missing field in a partial record gives no licence to promise stock.
  return product.manage_stock !== false && product.manage_stock !== null;
}
