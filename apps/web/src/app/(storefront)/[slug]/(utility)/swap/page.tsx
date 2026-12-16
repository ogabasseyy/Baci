import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/seo/json-ld';
import { OgabasseyV2Swap } from '@/components/storefront/ogabassey/pages/swap';
import { SwapPreparation } from '@/components/storefront/ogabassey/pages/swap-preparation';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { buildStoreUrl } from '@/lib/store-url';
import { buildSwapPageSchema } from '@/lib/storefront/lifecycle-service-schemas';
import { resolveStorefrontSeoTitleSeparator } from '@/lib/storefront-brand-settings';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import { getOgabasseyStaticParams } from '../../ogabassey-static-params';
import { UtilitySponsoredBreak } from '../UtilitySponsoredBreak';

export function generateStaticParams(): Array<{ slug: string }> {
  return getOgabasseyStaticParams();
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;

  if (!isValidMerchantIdentifier(slug)) {
    return {
      title: 'Store Not Found',
    };
  }

  const lookupKey = slug.toLowerCase();
  const merchant = isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(lookupKey)
    : await getCachedMerchant(lookupKey);

  if (!merchant || merchant.template_id !== OGABASSEY_TEMPLATE_ID) {
    return {
      title: 'Store Not Found',
    };
  }

  const baseUrl = buildStoreUrl(merchant);
  const canonicalUrl = `${baseUrl}/swap`;
  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    title: 'Swap Your Device',
    separator: resolveStorefrontSeoTitleSeparator(merchant),
    suffix: merchant.business_name,
    fallback: 'Swap Your Device',
  });
  const description =
    'Trade in an eligible phone, laptop, console or tablet, review valuation requirements, and use your device value toward an upgrade.';
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: metadataTitle,
    description,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      type: 'website',
      siteName: merchant.business_name,
      images: getStorefrontOpenGraphImages(baseUrl, title, merchant.logo_url),
    },
    twitter: buildStorefrontTwitterMetadata({
      baseUrl,
      businessName: merchant.business_name,
      description,
      images: [merchant.logo_url],
      socialMedia,
      title,
    }),
  };
}

export default async function SwapPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  // Validate identifier
  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  // Get merchant data handling both slugs and domains
  const lookupKey = slug.toLowerCase();
  const merchant = isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(lookupKey)
    : await getCachedMerchant(lookupKey);

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  // Only show for Ogabassey template (merchant-specific feature)
  if (merchant.template_id !== OGABASSEY_TEMPLATE_ID) {
    notFound();
  }

  const baseUrl = buildStoreUrl(merchant);
  const swapSchema = buildSwapPageSchema({
    merchantName: merchant.business_name || 'Ogabassey',
    isOgabassey: merchant.slug?.toLowerCase() === 'ogabassey',
    storeBaseUrl: baseUrl,
    swapUrl: `${baseUrl}/swap`,
    country: merchant.country,
  });

  return (
    <>
      <JsonLd data={swapSchema} />
      <OgabasseyV2Swap />
      <UtilitySponsoredBreak
        className="mx-auto max-w-[1400px] px-4 pb-10 md:px-6"
        merchantSlug={merchant.slug}
        placementKey="PRODUCT_GRID_MPU"
        slotInstance="swap-break"
      />
      <SwapPreparation />
    </>
  );
}
