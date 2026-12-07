import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ContentRouteLoading } from '@/app/(storefront)/[slug]/storefront-loading-ui';
import { JsonLd } from '@/components/seo/json-ld';
import { OgabasseyV2LegalDispute } from '@/components/storefront/ogabassey/pages/legal-dispute';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { buildStorefrontContentPageSchema } from '@/lib/build-storefront-content-page-schema';
import { getMerchantByIdentifier } from '@/lib/cached-data';
import { toTemplateMerchantData } from '@/lib/merchant-template-data';
import {
  generateMetaDescription,
  getIndexableRobotsMetadata,
} from '@/lib/seo-utils';
import { buildRequestScopedStoreUrl, buildStoreUrl } from '@/lib/store-url';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import { isLegalPagePublishable } from '../../is-legal-page-publishable';
import { TermsPageClient } from '../pages/terms/terms-page-client';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const merchant = await getMerchantByIdentifier(slug);

  if (!merchant) {
    return { title: 'Terms of Service' };
  }

  const isPublishable = isLegalPagePublishable(merchant, 'terms');

  const baseUrl = buildStoreUrl(merchant);
  const canonicalUrl = `${baseUrl}/terms`;
  const socialTitle = `Terms of Service | ${merchant.business_name}`;
  const description = generateMetaDescription(
    `Review the Terms of Service for ${merchant.business_name}, covering orders, pricing, payments, deliveries, returns, and storefront usage policies.`
  );
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: 'Terms of Service',
    description,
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
    twitter: buildStorefrontTwitterMetadata({
      baseUrl,
      businessName: merchant.business_name,
      description,
      images: [merchant.logo_url],
      socialMedia,
      title: socialTitle,
    }),
    alternates: {
      canonical: canonicalUrl,
    },
    robots: isPublishable
      ? getIndexableRobotsMetadata()
      : { index: false, follow: false },
  };
}

export default function TermsPage({ params }: PageProps) {
  return (
    <Suspense fallback={<ContentRouteLoading />}>
      <TermsPageContent params={params} />
    </Suspense>
  );
}

async function TermsPageContent({ params }: PageProps) {
  const { slug } = await params;
  const merchant = await getMerchantByIdentifier(slug);

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  if (!isLegalPagePublishable(merchant, 'terms')) {
    notFound();
  }

  const templateHasTermsPage =
    Boolean(merchant.template_id) &&
    merchant.template_id !== 'default' &&
    merchant.template_id !== 'puck';

  const baseUrl = buildRequestScopedStoreUrl(merchant, await headers());

  const termsSchema = buildStorefrontContentPageSchema({
    baseUrl,
    businessName: merchant.business_name,
    description: `Terms of Service for ${merchant.business_name}.`,
    logoUrl: merchant.logo_url,
    pageName: 'Terms of Service',
    path: '/terms',
    updatedAt: merchant.updated_at,
  });

  const jsonLdScript = <JsonLd data={termsSchema} />;

  // Resolve template component server-side for SEO (H1 in SSR HTML).
  // Only the Ogabassey template defines a Terms page; import it directly so
  // this route's chunk carries exactly this page. JSX is constructed outside
  // any guard (try/catch cannot catch render errors anyway).
  if (templateHasTermsPage) {
    const TemplateTerms =
      merchant.template_id === OGABASSEY_TEMPLATE_ID
        ? OgabasseyV2LegalDispute
        : null;
    if (TemplateTerms) {
      return (
        <>
          {jsonLdScript}
          <TemplateTerms merchant={toTemplateMerchantData(merchant)} />
        </>
      );
    }
  }

  // Fallback to default terms page
  return (
    <>
      {jsonLdScript}
      <TermsPageClient merchant={merchant} content={merchant.pages?.terms} />
    </>
  );
}
