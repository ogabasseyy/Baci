import type { Metadata } from 'next';
import { buildStoreUrl } from '@/lib/store-url';
import { buildGiftCardCatalogMetadata } from './build-gift-card-catalog-metadata';
import { getGiftCardCatalogMerchant } from './get-gift-card-catalog-merchant';
export async function getGiftCardHubMetadata(slug: string): Promise<Metadata> {
  const merchant = await getGiftCardCatalogMerchant(slug);
  if (!merchant) return { robots: { index: false, follow: false } };
  return buildGiftCardCatalogMetadata({
    canonical: `${buildStoreUrl(merchant)}/gift-cards`,
    title: 'Digital Gift Cards in Nigeria',
    description:
      'Browse PlayStation Store, Nintendo eShop, and Xbox gift cards. Check the account region, compare denominations, and preview prices in naira.',
  });
}
