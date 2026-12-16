import type { Metadata } from 'next';
import { buildGiftCardCatalogMetadata } from './build-gift-card-catalog-metadata';
import {
  type GiftCardFamilyPageProps,
  resolveCatalogPage,
} from './resolve-catalog-page';
export async function giftCardFamilyMetadata({
  params,
}: GiftCardFamilyPageProps): Promise<Metadata> {
  const { family, market, path, storeUrl, title } =
    await resolveCatalogPage(params);
  return buildGiftCardCatalogMetadata({
    title,
    canonical: `${storeUrl}${path}`,
    description: market
      ? `See ${family.name} for ${market.name}. Check the required account region, face values and redemption steps before requesting a naira price.`
      : `Compare ${family.name} by account country. See each region’s denominations and how to redeem before choosing a digital gift card.`,
    index: market ? market.index : family.markets.some(({ index }) => index),
  });
}
