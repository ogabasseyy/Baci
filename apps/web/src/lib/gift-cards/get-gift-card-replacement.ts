import { giftCardReplacementListings } from './gift-card-replacement-slugs';
import { getGiftCardPreviewCatalog } from './preview-catalog';

export function getGiftCardReplacement(productSlug: string) {
  const listing = giftCardReplacementListings.get(productSlug);
  if (!listing) return undefined;
  const card = getGiftCardPreviewCatalog().find(
    (item) => item.id === listing.id
  );
  return card && { ...card, image: listing.image };
}
