import type { CartSnapshot } from '@baci/shared/cart';
import {
  exactSantaMinorUnits,
  isSantaGrantedPriceWithinCeiling,
} from '@baci/shared/lib';
import type { SantaWishOffer } from '@baci/shared/lib/santa-wish-offer';
import type { Product } from '@/lib/products';
import type { SharedCartIntent } from './shared-cart-state';

export function resolveSantaMerchantCurrency(
  merchant:
    | { slug?: string; payout_currency?: string | null }
    | null
    | undefined,
  cartSlug: string | null
): string | null {
  if (!cartSlug || merchant?.slug !== cartSlug) return null;
  return merchant.payout_currency?.trim().toUpperCase() || null;
}

/** Santa prices one fresh catalog unit. Existing lines keep their own prices. */
export function canAddSantaOffer(
  offer: SantaWishOffer,
  product: Pick<
    Product,
    | 'id'
    | 'slug'
    | 'price'
    | 'has_variants'
    | 'minimum_order_quantity'
    | 'manage_stock'
    | 'stock'
  > & { max_discount_percentage?: number },
  quantity: number,
  existingProduct: boolean,
  currency: string | null | undefined
): boolean {
  return (
    quantity === 1 &&
    !existingProduct &&
    !product.has_variants &&
    (product.minimum_order_quantity ?? 1) <= 1 &&
    offer.productId === product.id &&
    offer.slug === product.slug &&
    Boolean(currency) &&
    offer.currency === currency &&
    (product.manage_stock === false || (product.stock ?? 0) > 0) &&
    offer.catalogPrice === product.price &&
    offer.grantedPrice <= product.price &&
    exactSantaMinorUnits(offer.grantedPrice) !== null &&
    isSantaGrantedPriceWithinCeiling(
      product.price,
      offer.grantedPrice,
      product.max_discount_percentage ?? 0
    ) &&
    Date.parse(offer.expiresAt) > Date.now()
  );
}

/** Recheck terms after a version conflict or delayed session bootstrap. */
export function canSendQueuedSantaAdd(
  intent: Extract<SharedCartIntent, { kind: 'add' }>,
  confirmed: CartSnapshot | null
): boolean {
  const offer = intent.options?.santaOffer;
  if (!offer) return true;

  const alreadyInCart =
    confirmed?.lines.some((line) => line.item.productId === offer.productId) ??
    false;
  return canAddSantaOffer(
    offer,
    intent.product,
    intent.quantity,
    alreadyInCart,
    confirmed?.currency
  );
}
