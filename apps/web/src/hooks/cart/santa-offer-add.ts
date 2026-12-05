import type { SantaWishOffer } from '@baci/shared/lib/santa-wish-offer';
import type { Product } from '@/lib/products';

/** Santa prices one fresh catalog unit. Existing lines keep their own prices. */
export function canAddSantaOffer(
  offer: SantaWishOffer,
  product: Pick<
    Product,
    'id' | 'price' | 'has_variants' | 'minimum_order_quantity'
  >,
  quantity: number,
  existingProduct: boolean
): boolean {
  return (
    quantity === 1 &&
    !existingProduct &&
    !product.has_variants &&
    (product.minimum_order_quantity ?? 1) <= 1 &&
    offer.productId === product.id &&
    offer.catalogPrice === product.price &&
    offer.grantedPrice >= 0 &&
    offer.grantedPrice <= product.price &&
    Date.parse(offer.expiresAt) > Date.now()
  );
}
