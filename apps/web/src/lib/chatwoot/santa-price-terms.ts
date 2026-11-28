import { isSantaGrantedPriceWithinCeiling } from '@baci/shared/lib';
import type { ChatSantaOffer } from '@/schemas/chat-santa-offer';

/** What a product's price and discount limit are right now. */
export type SantaProductTerms = {
  productId: string;
  slug: string;
  name: string;
  catalogPrice: number;
  maxDiscountPercentage: number;
};

/**
 * Whole minor units, rounded up, so rounding never takes more than was granted.
 */
export function santaMinorUnits(price: number): number {
  return Math.max(0, Math.ceil(price * 100 - 1e-6));
}

/**
 * The offer at the price that will be both shown and charged, or null when
 * today's terms refuse it.
 */
export function offerWithinSantaTerms(
  terms: SantaProductTerms,
  grantedPrice: number,
  currency: string
): ChatSantaOffer | null {
  const price = santaMinorUnits(grantedPrice) / 100;
  if (
    price > terms.catalogPrice ||
    !isSantaGrantedPriceWithinCeiling(
      terms.catalogPrice,
      price,
      terms.maxDiscountPercentage
    )
  ) {
    return null;
  }
  return {
    productId: terms.productId,
    slug: terms.slug,
    name: terms.name,
    catalogPrice: terms.catalogPrice,
    grantedPrice: price,
    currency,
  };
}
