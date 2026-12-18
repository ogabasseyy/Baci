import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ImeiCheckerHero } from '@/components/storefront/ogabassey/pages/imei-checker-hero';
import { OgabasseyImeiCheckerShell } from '@/components/storefront/ogabassey/pages/imei-checker-shell';
import { hasImeiServicePages } from '@/config/has-imei-service-pages';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { buildStoreUrl } from '@/lib/store-url';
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
import { ImeiCheckFallback } from './imei-check-fallback';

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
  const canonicalUrl = `${baseUrl}/imei-check`;
  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    title: 'Phone IMEI Check & Verification',
    separator: resolveStorefrontSeoTitleSeparator(merchant),
    suffix: merchant.business_name,
    fallback: 'Phone IMEI Check & Verification',
  });
  const description =
    'Check phone IMEI status, review verification requirements, and confirm device identity before buying, swapping, repairing or reselling a phone.';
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

export function generateStaticParams(): Array<{ slug: string }> {
  return getOgabasseyStaticParams();
}

export async function ImeiCheckResolvedContent({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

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

  if (merchant.template_id !== OGABASSEY_TEMPLATE_ID) {
    notFound();
  }

  const { ImeiCheckPageContent } = await import('./imei-check-page-content');
  const storeBaseUrl = buildStoreUrl(merchant);

  return (
    <ImeiCheckPageContent
      country={merchant.country}
      isOgabassey={merchant.slug?.toLowerCase() === 'ogabassey'}
      merchantName={merchant.business_name || 'Ogabassey'}
      merchantSlug={merchant.slug}
      servicePageBaseUrl={
        hasImeiServicePages(merchant) ? storeBaseUrl : undefined
      }
      storeBaseUrl={storeBaseUrl}
      omitHero
    />
  );
}

export default function ImeiCheckPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return (
    <OgabasseyImeiCheckerShell>
      <ImeiCheckerHero />
      <Suspense fallback={<ImeiCheckFallback hideHero />}>
        <ImeiCheckResolvedContent params={params} />
      </Suspense>
    </OgabasseyImeiCheckerShell>
  );
}
