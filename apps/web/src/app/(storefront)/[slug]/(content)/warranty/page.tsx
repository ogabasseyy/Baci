import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ContentRouteLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import {
  generateMetaDescription,
  getIndexableRobotsMetadata,
} from '@/lib/seo-utils';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { hasPublishableWarrantyPolicy } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import { getTrustRouteContext } from '../trust-route-context';
import { WarrantyPageContent } from './warranty-page-content';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const context = await getTrustRouteContext(slug);

  if (!context) {
    return { title: 'Warranty Policy' };
  }

  if (!hasPublishableWarrantyPolicy(context.trustProfile)) {
    notFound();
  }

  const warrantyPolicy = context.trustProfile.warrantyPolicy;

  if (!warrantyPolicy) {
    notFound();
  }

  const businessName = context.merchant.business_name;
  const canonicalUrl = `${context.baseUrl}/warranty`;
  const socialTitle = `Warranty Policy | ${businessName}`;
  const fallbackDescription = `Review ${businessName}'s warranty policy, coverage duration, eligible hardware defects, exclusions, and how to request warranty support.`;
  const rawDescription = warrantyPolicy.summary
    ? warrantyPolicy.summary.toLowerCase().includes(businessName.toLowerCase())
      ? warrantyPolicy.summary
      : `${warrantyPolicy.summary} See full warranty coverage and support steps at ${businessName}.`
    : fallbackDescription;
  const description = generateMetaDescription(rawDescription);
  const socialMedia = context.merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: 'Warranty Policy',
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
    robots: getIndexableRobotsMetadata(),
  };
}

export default function WarrantyPage({ params }: PageProps) {
  return (
    <Suspense fallback={<ContentRouteLoading />}>
      <WarrantyPageContent params={params} />
    </Suspense>
  );
}
