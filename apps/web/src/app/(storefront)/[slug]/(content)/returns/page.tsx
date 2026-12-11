import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ContentRouteLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import {
  generateMetaDescription,
  getIndexableRobotsMetadata,
} from '@/lib/seo-utils';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { hasPublishableReturnsPolicy } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import { getTrustRouteContext } from '../trust-route-context';
import { ReturnsPageContent } from './returns-page-content';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const context = await getTrustRouteContext(slug);

  if (!context) {
    return { title: 'Returns Policy' };
  }

  const returnPolicy = context.trustProfile.returnPolicy;
  const businessName = context.merchant.business_name;
  const canonicalUrl = `${context.baseUrl}/returns`;
  const socialTitle = `Returns Policy | ${businessName}`;
  const windowPhrase = returnPolicy?.windowDays
    ? `the ${returnPolicy.windowDays}-day return window, `
    : '';
  const fallbackDescription = `Review ${businessName}'s returns policy, including ${windowPhrase}eligibility criteria, refund steps, and how to submit a return request.`;
  const rawDescription = returnPolicy?.summary
    ? returnPolicy.summary.toLowerCase().includes(businessName.toLowerCase())
      ? returnPolicy.summary
      : `${returnPolicy.summary} Review return eligibility and instructions at ${businessName}.`
    : fallbackDescription;
  const description = generateMetaDescription(rawDescription);
  const socialMedia = context.merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: 'Returns Policy',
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
    robots: hasPublishableReturnsPolicy(context.trustProfile)
      ? getIndexableRobotsMetadata()
      : { index: false, follow: true },
  };
}

export default function ReturnsPage({ params }: PageProps) {
  return (
    <Suspense fallback={<ContentRouteLoading />}>
      <ReturnsPageContent params={params} />
    </Suspense>
  );
}
