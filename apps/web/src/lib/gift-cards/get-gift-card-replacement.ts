import { giftCardReplacementSlugs } from './gift-card-replacement-slugs';
import { getGiftCardPreviewCatalog } from './preview-catalog';

export function getGiftCardReplacement(productSlug: string) {
  const id = giftCardReplacementSlugs.get(productSlug);
  return id
    ? getGiftCardPreviewCatalog().find((card) => card.id === id)
    : undefined;
}
