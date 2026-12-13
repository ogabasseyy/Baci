import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ContentRouteLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import { getMerchantByIdentifier } from '@/lib/cached-data';
import { hasPublishableFaqContent } from '@/lib/has-publishable-faq-content';
import { getIndexableRobotsMetadata } from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import { FAQContent } from './faq-content';
import { FAQJsonLd } from './faq-json-ld';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const merchant = await getMerchantByIdentifier(slug);

  if (!merchant) {
    notFound();
  }

  const baseUrl = buildStoreUrl(merchant);
  const canonicalUrl = `${baseUrl}/faq`;
  const socialTitle = `FAQ | ${merchant.business_name}`;
  const isElectronicsMerchant = merchant.business_type
    ? merchant.business_type === 'electronics'
    : merchant.slug === 'ogabassey';
  const description = isElectronicsMerchant
    ? `Get answers to common questions about orders, delivery, device warranty, swaps, repairs, and payments at ${merchant.business_name}.`
    : `Get clear answers to common questions about ordering, delivery, returns, payments, and customer support at ${merchant.business_name}.`;
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: 'FAQ',
    description,
    twitter: buildStorefrontTwitterMetadata({
      baseUrl,
      businessName: merchant.business_name,
      description,
      images: [merchant.logo_url],
      socialMedia,
      title: socialTitle,
    }),
    openGraph: {
      title: socialTitle,
      description,
      type: 'website',
      url: canonicalUrl,
      siteName: merchant.business_name,
      images: getStorefrontOpenGraphImages(
        baseUrl,
        socialTitle,
        merchant.logo_url
      ),
    },
    alternates: {
      canonical: canonicalUrl,
    },
    robots: hasPublishableFaqContent(merchant)
      ? getIndexableRobotsMetadata()
      : { index: false, follow: true },
  };
}

/** Streams FAQ JSON-LD separately while the visible page content loads. */
export default function FAQPage({ params }: PageProps) {
  return (
    <>
      <Suspense fallback={null}>
        <FAQJsonLd params={params} />
      </Suspense>
      <Suspense fallback={<ContentRouteLoading />}>
        <FAQContent params={params} />
      </Suspense>
    </>
  );
}
