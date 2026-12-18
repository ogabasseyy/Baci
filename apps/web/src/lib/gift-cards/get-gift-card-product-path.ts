import { giftCardReplacementSlugs } from './gift-card-replacement-slugs';

export function getGiftCardProductPath(cardId: string) {
  for (const [slug, id] of giftCardReplacementSlugs) {
    if (id === cardId) return `/gift-cards/buy/${slug}`;
  }
  return `/gift-cards?selection=${encodeURIComponent(cardId)}`;
}
