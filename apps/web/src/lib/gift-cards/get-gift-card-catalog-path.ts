import {
  type GiftCardFamily,
  type GiftCardMarket,
  giftCardCatalogPath,
} from './catalog-pages';
export function getGiftCardCatalogPath(
  family: GiftCardFamily,
  market?: GiftCardMarket
) {
  const path = `${giftCardCatalogPath}/brands/${family.slug}`;
  return market ? `${path}/${market.slug}` : path;
}
