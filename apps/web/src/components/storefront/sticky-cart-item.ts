import { normalizeCanonicalProductCondition } from '@baci/shared/lib';
import type { CartItem } from '@/hooks/cart/cart-types';
import type { Product, ProductVariant } from '@/lib/products';

/**
 * Matches the active cart line for StickyAddToCart using the same offer,
 * variant, and condition rules as ProductDetailClient.
 */
export function findStickyCartItem({
  cart,
  product,
  selectedCondition,
  selectedOfferId,
  selectedVariant,
}: {
  cart: CartItem[];
  product: Product;
  selectedCondition?: string;
  selectedOfferId?: string;
  selectedVariant?: ProductVariant | null;
}): CartItem | undefined {
  const effectiveSelectedCondition =
    normalizeCanonicalProductCondition(
      selectedCondition ?? product.condition
    ) || 'new';

  return cart.find((item) => {
    if (selectedVariant) {
      return item.id === product.id && item.variantId === selectedVariant.id;
    }
    if (item.id !== product.id || item.variantId) return false;
    if (selectedOfferId) return item.offerId === selectedOfferId;
    if (item.offerId) return false;

    return (
      (normalizeCanonicalProductCondition(
        item.condition ?? product.condition
      ) || 'new') === effectiveSelectedCondition
    );
  });
}
