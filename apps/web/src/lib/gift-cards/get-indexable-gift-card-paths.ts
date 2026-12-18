import { giftCardCatalogPath, giftCardFamilies } from './catalog-pages';
import { getGiftCardCatalogPath } from './get-gift-card-catalog-path';
export function getIndexableGiftCardPaths() {
  return [
    giftCardCatalogPath,
    ...giftCardFamilies.flatMap((family) => {
      const approved = family.markets.filter(
        (market) => market.index && market.amounts.length > 0
      );
      return approved.length > 0
        ? [
            getGiftCardCatalogPath(family),
            ...approved.map((market) => getGiftCardCatalogPath(family, market)),
          ]
        : [];
    }),
  ];
}
