export const PROTECTIVE_ACCESSORY_PATTERN =
  /screen\s*(?:guard|protector)|tempered\s*glass|\b(?:case|pouch|cover|sleeve)\b/i;

export interface ProtectiveAccessoryCandidate {
  id: string;
  name: string;
  category?: string | null;
  description?: string | null;
  price: number | string;
  manage_stock?: boolean | null;
  stock?: number | null;
  has_variants?: boolean | null;
}

/**
 * Selects in-stock simple products for the insurance opt-out upsell,
 * prioritizing protective accessories (screen guards, cases, covers) up to `limit`.
 */
export function selectProtectiveAccessories<
  T extends ProtectiveAccessoryCandidate,
>(products: readonly T[], limit = 3): T[] {
  const inStock = products.filter(
    (product) =>
      Number(product.price) > 0 &&
      !product.has_variants &&
      (!product.manage_stock || Number(product.stock ?? 1) > 0)
  );
  const protective = inStock.filter((product) =>
    PROTECTIVE_ACCESSORY_PATTERN.test(
      `${product.name} ${product.category ?? ''} ${product.description ?? ''}`
    )
  );
  const others = inStock.filter((product) => !protective.includes(product));
  return [...protective, ...others].slice(0, limit);
}
