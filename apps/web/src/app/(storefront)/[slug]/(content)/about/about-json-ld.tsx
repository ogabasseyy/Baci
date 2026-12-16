import { JsonLd } from '@/components/seo/json-ld';
import { OGABASSEY_DEFAULT_MISSION } from '@/components/storefront/ogabassey/pages/ogabassey-default-mission';
import { OGABASSEY_DEFAULT_STORY } from '@/components/storefront/ogabassey/pages/ogabassey-default-story';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { getMerchantByIdentifier } from '@/lib/cached-data';
import { buildStoreUrl } from '@/lib/store-url';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { enrichMerchantReviewAuthority } from '@/lib/storefront-trust/enrich-merchant-review-authority';
import {
  generateAboutPageJsonLd,
  hasAboutPageContent,
  type MerchantAboutPage,
} from '@/types/about-page';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function AboutJsonLd({ params }: PageProps) {
  const { slug } = await params;
  const merchant = await getMerchantByIdentifier(slug);

  if (!merchant || isStorefrontUnpublished(merchant)) return null;

  const rawAboutPage = (merchant.about_page || {}) as MerchantAboutPage;
  const isOgabasseyTemplate = merchant.template_id === OGABASSEY_TEMPLATE_ID;
  const isOgabasseyMerchant = merchant.slug?.toLowerCase() === 'ogabassey';
  if (
    !hasAboutPageContent(rawAboutPage, merchant.pages?.about) &&
    !isOgabasseyTemplate
  ) {
    return null;
  }

  const aboutPage: MerchantAboutPage = isOgabasseyMerchant
    ? {
        ...rawAboutPage,
        story:
          rawAboutPage.story ||
          merchant.pages?.about ||
          OGABASSEY_DEFAULT_STORY,
        mission: rawAboutPage.mission || OGABASSEY_DEFAULT_MISSION,
      }
    : rawAboutPage;

  const baseUrl = buildStoreUrl(merchant);
  const baseTrustProfile = buildMerchantTrustProfile(merchant, baseUrl);
  const trustProfile = baseTrustProfile.merchantReviewAuthority
    ? await enrichMerchantReviewAuthority(baseTrustProfile)
    : baseTrustProfile;
  const jsonLd = generateAboutPageJsonLd(
    merchant,
    aboutPage,
    baseUrl,
    trustProfile
  );

  return <JsonLd data={jsonLd} />;
}
