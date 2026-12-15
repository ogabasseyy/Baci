import type { Metadata } from 'next';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { isGiftCardPreviewEnabled } from '@/lib/gift-cards/preview-catalog';
import { buildStoreUrl } from '@/lib/store-url';
import { isStorefrontUnpublished } from '@/lib/storefront-published';

export async function getGiftCardCatalogMerchant(slug: string) {
  const merchant = await getRequestScopedMerchant(slug);
  return merchant &&
    !isStorefrontUnpublished(merchant) &&
    isGiftCardPreviewEnabled(merchant.slug)
    ? merchant
    : null;
}

export function buildGiftCardCatalogMetadata({
  canonical,
  title,
  description,
  index = true,
}: {
  canonical: string;
  title: string;
  description: string;
  index?: boolean;
}): Metadata {
  const robots = { index, follow: true };
  return {
    title: { absolute: `${title} | Ogabassey` },
    description,
    robots: { ...robots, googleBot: robots },
    alternates: { canonical },
    openGraph: {
      type: 'website',
      title,
      description,
      url: canonical,
      siteName: 'Ogabassey',
    },
  };
}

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
