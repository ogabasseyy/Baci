const MULTI_UNIT_ASSURANCE_ERROR =
  'Ogabassey Assurance covers one device per order item. Please set quantity to 1 per insured item or add each insured device as a separate item.';

/**
 * Direct/legacy checkouts must submit one item row per assured unit.
 * Shared-cart bound checkouts preserve the 1:1 cart_line_id + quantity
 * representation here so create_storefront_order_with_cart_binding can verify
 * the snapshot before expanding multi-unit assured items post-validation.
 */
export function validateOrderAssuranceItems(
  items: ReadonlyArray<{ has_assurance?: boolean; quantity: number }>,
  hasSharedCartBinding: boolean
): string | null {
  if (hasSharedCartBinding) return null;
  if (items.some((item) => item.has_assurance && item.quantity > 1)) {
    return MULTI_UNIT_ASSURANCE_ERROR;
  }
  return null;
}
