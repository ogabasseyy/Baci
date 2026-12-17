import { giftCardFamilies } from './catalog-pages';
export function getGiftCardFamily(slug: string) {
  return giftCardFamilies.find((family) => family.slug === slug);
}
