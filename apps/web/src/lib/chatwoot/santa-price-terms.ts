import {
  exactSantaMinorUnits,
  isSantaGrantedPriceWithinCeiling,
  santaMinorUnits,
} from '@baci/shared/lib';
import {
  CHAT_SANTA_MAX_NAME_LENGTH,
  type ChatSantaOffer,
} from '@/schemas/chat-santa-offer';

/** What a product's price and discount limit are right now. */
export type SantaProductTerms = {
  productId: string;
  slug: string;
  name: string;
  catalogPrice: number;
  maxDiscountPercentage: number;
};

export { santaMinorUnits };

/**
 * The offer at the price that will be both shown and charged, or null when
 * today's terms refuse it.
 */
export function offerWithinSantaTerms(
  terms: SantaProductTerms,
  grantedPrice: number,
  currency: string
): ChatSantaOffer | null {
  const quotedMinor = santaMinorUnits(grantedPrice);
  const price = quotedMinor / 100;
  if (
    exactSantaMinorUnits(price) !== quotedMinor ||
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
    // Shortened here, so what is shown and stored passes redemption's check.
    name: terms.name.slice(0, CHAT_SANTA_MAX_NAME_LENGTH),
    catalogPrice: terms.catalogPrice,
    grantedPrice: price,
    currency,
  };
}
