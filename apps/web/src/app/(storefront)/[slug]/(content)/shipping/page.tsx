import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ContentRouteLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import {
  generateMetaDescription,
  getIndexableRobotsMetadata,
} from '@/lib/seo-utils';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { hasPublishableShippingPolicy } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import { getTrustRouteContext } from '../trust-route-context';
import { ShippingPageContent } from './shipping-page-content';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const context = await getTrustRouteContext(slug);

  if (!context) {
    return { title: 'Shipping Policy' };
  }

  const shippingPolicy = context.trustProfile.shippingPolicy;
  const businessName = context.merchant.business_name;
  const canonicalUrl = `${context.baseUrl}/shipping`;
  const socialTitle = `Shipping Policy | ${businessName}`;
  const fallbackDescription = `Check ${businessName}'s shipping policy, delivery coverage, order handling times, transit estimates, and checkout delivery fee details.`;
  const rawDescription = shippingPolicy?.summary
    ? shippingPolicy.summary.toLowerCase().includes(businessName.toLowerCase())
      ? shippingPolicy.summary
      : `${shippingPolicy.summary} See delivery coverage and timelines at ${businessName}.`
    : fallbackDescription;
  const description = generateMetaDescription(rawDescription);
  const socialMedia = context.merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: 'Shipping Policy',
    description,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: socialTitle,
      description,
      type: 'website',
      url: canonicalUrl,
      siteName: businessName,
      images: getStorefrontOpenGraphImages(
        context.baseUrl,
        socialTitle,
        context.merchant.logo_url
      ),
    },
    twitter: buildStorefrontTwitterMetadata({
      baseUrl: context.baseUrl,
      businessName,
      description,
      images: [context.merchant.logo_url],
      socialMedia,
      title: socialTitle,
    }),
    robots: hasPublishableShippingPolicy(context.trustProfile)
      ? getIndexableRobotsMetadata()
      : { index: false, follow: true },
  };
}

export default function ShippingPage({ params }: PageProps) {
  return (
    <Suspense fallback={<ContentRouteLoading />}>
      <ShippingPageContent params={params} />
    </Suspense>
  );
}
