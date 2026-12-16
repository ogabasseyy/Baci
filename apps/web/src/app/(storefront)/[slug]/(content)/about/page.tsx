import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { OgabasseyV2AboutUs } from '@/components/storefront/ogabassey/pages/about-us';
import { OGABASSEY_DEFAULT_STORY } from '@/components/storefront/ogabassey/pages/ogabassey-default-story';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { getMerchantByIdentifier } from '@/lib/cached-data';
import { toTemplateMerchantData } from '@/lib/merchant-template-data';
import {
  generateMetaDescription,
  getIndexableRobotsMetadata,
} from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { enrichMerchantReviewAuthority } from '@/lib/storefront-trust/enrich-merchant-review-authority';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import {
  hasAnyRenderedAboutField,
  type MerchantAboutPage,
} from '@/types/about-page';
import { ContentPageCrawlSummary } from '../content-page-crawl-summary';
import { AboutPageClient } from '../pages/about/about-page-client';
import { AboutJsonLd } from './about-json-ld';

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

  const aboutPage = (merchant.about_page || {}) as MerchantAboutPage;
  const legacyAboutContent = merchant.pages?.about;
  const isOgabasseyMerchant = merchant.slug?.toLowerCase() === 'ogabassey';

  const description =
    aboutPage.story ||
    aboutPage.mission ||
    legacyAboutContent ||
    (isOgabasseyMerchant ? OGABASSEY_DEFAULT_STORY : undefined) ||
    merchant.site_description ||
    `Discover ${merchant.business_name}'s story, mission, verified store details, and customer support commitments before you shop.`;
  const baseUrl = buildStoreUrl(merchant);
  const canonicalUrl = `${baseUrl}/about`;
  const seoDescription = generateMetaDescription(description);
  const socialTitle = `About ${merchant.business_name}`;
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;

  return {
    title: 'About Us',
    description: seoDescription,
    openGraph: {
      title: socialTitle,
      description: seoDescription,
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
      description: seoDescription,
      images: [merchant.logo_url],
      socialMedia,
      title: socialTitle,
    }),
    alternates: {
      canonical: canonicalUrl,
    },
    robots: getIndexableRobotsMetadata(),
  };
}

/** Streams JSON-LD separately while the visible page content loads. */
export default function AboutPage({ params }: PageProps) {
  return (
    <>
      <Suspense fallback={null}>
        <AboutJsonLd params={params} />
      </Suspense>
      <AboutContent params={params} />
    </>
  );
}

async function AboutContent({ params }: PageProps) {
  const { slug } = await params;
  const merchant = await getMerchantByIdentifier(slug);

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  const aboutPage = (merchant.about_page || {}) as MerchantAboutPage;
  const legacyAboutContent = merchant.pages?.about;

  // Resolve template component server-side for SEO (H1 in SSR HTML).
  // The component is imported directly (only the Ogabassey template defines
  // an About page), so there is no async module load to guard — construct
  // the data, JSX stays outside as before.
  const TemplateAbout =
    merchant.template_id === OGABASSEY_TEMPLATE_ID ? OgabasseyV2AboutUs : null;
  const baseTrustProfile = buildMerchantTrustProfile(
    merchant,
    buildStoreUrl(merchant)
  );
  const trustProfile = baseTrustProfile?.merchantReviewAuthority
    ? await enrichMerchantReviewAuthority(baseTrustProfile)
    : baseTrustProfile;
  const reviewAuthority = trustProfile?.merchantReviewAuthority;

  // Resolve the component data, but construct the JSX outside —
  // try/catch cannot catch React render errors.
  if (TemplateAbout) {
    const merchantData = toTemplateMerchantData(merchant);
    return (
      <>
        <TemplateAbout
          merchant={merchantData}
          returnWindowDays={trustProfile?.returnPolicy?.windowDays}
          reviewAuthority={reviewAuthority}
        />
        <ContentPageCrawlSummary
          kind="about"
          merchantName={merchant.business_name}
          businessType={merchant.business_type}
        />
      </>
    );
  }

  const resolvedAboutPage: MerchantAboutPage =
    hasAnyRenderedAboutField(aboutPage) &&
    typeof reviewAuthority?.rating === 'number' &&
    typeof reviewAuthority?.totalReviews === 'number' &&
    reviewAuthority.totalReviews > 0
      ? {
          ...aboutPage,
          social_proof: {
            ...aboutPage.social_proof,
            rating: reviewAuthority.rating,
            review_count: reviewAuthority.totalReviews,
          },
        }
      : aboutPage;

  // Fallback to default about page
  return (
    <AboutPageClient
      merchant={merchant}
      aboutPage={resolvedAboutPage}
      legacyContent={legacyAboutContent}
    >
      <ContentPageCrawlSummary
        kind="about"
        merchantName={merchant.business_name}
        businessType={merchant.business_type}
      />
    </AboutPageClient>
  );
}
