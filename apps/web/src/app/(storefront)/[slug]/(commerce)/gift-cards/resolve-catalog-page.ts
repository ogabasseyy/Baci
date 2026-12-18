import { notFound } from 'next/navigation';
import { getGiftCardCatalogPath } from '@/lib/gift-cards/get-gift-card-catalog-path';
import { getGiftCardFamily } from '@/lib/gift-cards/get-gift-card-family';
import { buildStoreUrl } from '@/lib/store-url';
import { getGiftCardCatalogMerchant } from './get-gift-card-catalog-merchant';
export type GiftCardFamilyPageProps = {
  params: Promise<{ slug: string; familySlug: string; countrySlug?: string }>;
  searchParams: Promise<{
    country?: string | string[];
    amount?: string | string[];
  }>;
};

export async function resolveCatalogPage(
  params: GiftCardFamilyPageProps['params']
) {
  const { slug, familySlug, countrySlug } = await params;
  const family = getGiftCardFamily(familySlug);
  if (!family) notFound();
  const market = family.markets.find(
    ({ slug: region }) => region === countrySlug
  );
  if (countrySlug && !market) notFound();
  const merchant = await getGiftCardCatalogMerchant(slug);
  if (!merchant) notFound();
  const path = getGiftCardCatalogPath(family, market);
  const storeUrl = buildStoreUrl(merchant);
  const title = market
    ? `${family.name} for ${market.name} Accounts`
    : family.name;
  return { family, market, merchant, path, storeUrl, title };
}
