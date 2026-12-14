import type { Product } from '@/lib/products';
import { canAddVerifiedVariant } from './can-add-verified-variant';
import type { AddToCartOptions, SharedCartDisplayItem } from './cart-types';

type PendingAdd = Pick<
  SharedCartDisplayItem,
  'id' | 'image' | 'variantId' | 'price' | 'quantity'
>;
export type PendingCartAdds = WeakMap<SharedCartDisplayItem[], PendingAdd[]>;

// Each boundary has its own ledger for the current immutable cart snapshot.
// Return a receipt callback so rejected or throwing dispatches never use stock.
export function planVariantAdd(
  pending: PendingCartAdds,
  lines: SharedCartDisplayItem[],
  product: Product,
  quantity: number,
  options?: AddToCartOptions
): ((sent: number) => void) | null {
  const sku = options?.variantId;
  const queued = pending.get(lines) ?? [];
  if (
    options?.verifiedVariant === true &&
    (!sku ||
      !canAddVerifiedVariant([...lines, ...queued], product, sku, quantity))
  )
    return null;
  return (sent) => {
    if (!sku || !Number.isSafeInteger(sent) || sent < 1) return;
    pending.set(lines, queued);
    queued.push({
      id: product.id,
      price: product.price,
      image: product.image,
      variantId: sku,
      quantity: sent,
    });
  };
}
