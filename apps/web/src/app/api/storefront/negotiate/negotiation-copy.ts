export const DEFAULT_NON_NEGOTIABLE_PRICE_MESSAGE =
  'This item is already at our lowest price, though Pay Small Small or flexible checkout options may still be available.';

export function resolveNonNegotiablePriceMessage(
  override?: string | null
): string {
  return override?.trim() || DEFAULT_NON_NEGOTIABLE_PRICE_MESSAGE;
}
