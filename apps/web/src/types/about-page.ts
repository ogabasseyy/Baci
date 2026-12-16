/**
 * Types for the structured merchant About page
 * These types support rich SEO with schema.org AboutPage markup
 */

import type { JsonLdStructuredData } from '@/lib/json-ld-types';
import { generateOrganizationSchema } from '@/lib/seo-utils';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import { getVideoEmbedUrl } from '@/lib/video-embed';

export interface TeamMember {
  name: string;
  role: string;
  bio?: string;
  image?: string;
  social_links?: {
    linkedin?: string;
    twitter?: string;
    instagram?: string;
  };
}

export interface Milestone {
  year: number;
  title: string;
  description?: string;
}

export interface Award {
  title: string;
  year?: number;
  issuer?: string;
}

export interface MediaFeature {
  publication: string;
  title: string;
  url?: string;
  date?: string;
}

export interface SocialProof {
  customers_served?: number;
  years_in_business?: number;
  products_sold?: number;
  rating?: number;
  review_count?: number;
}

export interface MerchantAboutPage {
  // Brand Story
  story?: string;
  mission?: string;
  vision?: string;
  values?: string[];

  // Founder/Leadership
  founded_year?: number;
  founder_name?: string;
  founder_bio?: string;
  founder_image?: string;

  // Team
  team?: TeamMember[];

  // History & Achievements
  milestones?: Milestone[];
  awards?: Award[];
  certifications?: string[];
  media_features?: MediaFeature[];

  // Social Proof
  social_proof?: SocialProof;

  // Media
  gallery?: string[];
  video_url?: string;
}

/**
 * Describes which structured about-page sections will actually render for
 * a given merchant. Shared between the server-side gate
 * (`hasAboutPageContent` → `notFound()`) and the client-side render-gate
 * (`AboutPageClient`), so the two can't drift and render an empty "About"
 * page for a merchant whose only populated fields aren't wired into the UI.
 *
 * Fields intentionally excluded (not rendered in `about-page-client.tsx`):
 *   - certifications, media_features (no UI sections wired up yet)
 *   - founder_bio, founder_image, founded_year (render only inside the
 *     founder section, which is itself gated on `founder_name`)
 */
export function getRenderedAboutFields(aboutPage: MerchantAboutPage) {
  return {
    story: Boolean(aboutPage.story),
    mission: Boolean(aboutPage.mission),
    vision: Boolean(aboutPage.vision),
    values: Boolean(aboutPage.values && aboutPage.values.length > 0),
    founder: Boolean(aboutPage.founder_name),
    team: Boolean(aboutPage.team && aboutPage.team.length > 0),
    milestones: Boolean(
      aboutPage.milestones && aboutPage.milestones.length > 0
    ),
    awards: Boolean(aboutPage.awards && aboutPage.awards.length > 0),
    // Only count social_proof keys the client actually renders as stats.
    // `review_count` alone (without `rating`) has no card in the UI, so
    // treating it as "has content" rendered an empty stats grid.
    socialProof: Boolean(
      aboutPage.social_proof?.years_in_business ||
        aboutPage.social_proof?.customers_served ||
        aboutPage.social_proof?.products_sold ||
        aboutPage.social_proof?.rating
    ),
    gallery: Boolean(aboutPage.gallery && aboutPage.gallery.length > 0),
    // Only gate on video_url that actually produces a supported embed —
    // `about-page-client.tsx` refuses to render unsupported URLs, so an
    // unembeddable link otherwise passes the gate and opens an empty page.
    videoUrl: Boolean(
      aboutPage.video_url && getVideoEmbedUrl(aboutPage.video_url)
    ),
  };
}

/**
 * True when at least one rendered structured about-page section has content.
 * Use from the client to choose between structured layout and legacy HTML.
 */
export function hasAnyRenderedAboutField(
  aboutPage: MerchantAboutPage
): boolean {
  return Object.values(getRenderedAboutFields(aboutPage)).some(Boolean);
}

/**
 * Whether the merchant has enough about-page content to justify rendering
 * an About page. Used by both generateMetadata and the page body to short
 * circuit to `notFound()` for merchants that haven't populated either the
 * structured sections or the legacy HTML body.
 */
export function hasAboutPageContent(
  aboutPage: MerchantAboutPage,
  legacyAboutContent?: string | null
): boolean {
  return hasAnyRenderedAboutField(aboutPage) || Boolean(legacyAboutContent);
}

/**
 * Generate JSON-LD structured data for the About page
 * Implements schema.org AboutPage and Organization types
 */
export function generateAboutPageJsonLd(
  merchant: {
    business_name: string;
    slug?: string;
    logo_url?: string;
    country?: string;
    email?: string;
    social_media?: Record<string, string>;
  },
  aboutPage: MerchantAboutPage,
  baseUrl: string,
  trustProfile?: MerchantTrustProfile
): JsonLdStructuredData {
  const organizationData = generateOrganizationSchema({
    name: merchant.business_name,
    url: baseUrl,
    country: merchant.country,
    logo: merchant.logo_url || undefined,
    email: merchant.email || undefined,
    socialMedia: merchant.social_media,
    foundingDate: aboutPage.founded_year
      ? aboutPage.founded_year.toString()
      : trustProfile?.foundedYear?.toString(),
    trustProfile,
  });

  if (aboutPage.founder_name) {
    organizationData.founder = {
      '@type': 'Person',
      name: aboutPage.founder_name,
      ...(aboutPage.founder_bio && { description: aboutPage.founder_bio }),
      ...(aboutPage.founder_image && { image: aboutPage.founder_image }),
    };
  }

  if (aboutPage.story) {
    organizationData.description = aboutPage.story;
  }

  if (aboutPage.mission) {
    organizationData.slogan = aboutPage.mission;
  }

  // Add team members as employees
  if (aboutPage.team && aboutPage.team.length > 0) {
    organizationData.employee = aboutPage.team.map((member) => ({
      '@type': 'Person',
      name: member.name,
      jobTitle: member.role,
      ...(member.bio && { description: member.bio }),
      ...(member.image && { image: member.image }),
    }));
  }

  // Add awards
  if (aboutPage.awards && aboutPage.awards.length > 0) {
    organizationData.award = aboutPage.awards.map((award) => award.title);
  }

  // Prefer verified review-authority AggregateRating from generateOrganizationSchema;
  // fall back to legacy social_proof only when no verified rating is present.
  if (
    !organizationData.aggregateRating &&
    aboutPage.social_proof?.rating &&
    aboutPage.social_proof?.review_count
  ) {
    organizationData.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: aboutPage.social_proof.rating,
      reviewCount: aboutPage.social_proof.review_count,
    };
  }

  // Wrap in AboutPage for the page itself
  return {
    '@context': 'https://schema.org',
    '@type': 'AboutPage',
    name: `About ${merchant.business_name}`,
    url: `${baseUrl}/about`,
    mainEntity: organizationData,
  };
}
