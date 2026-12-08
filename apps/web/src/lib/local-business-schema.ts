import { filterBrandMatchedSocialProfiles } from '@/lib/brand-matched-social-profiles';
import type { JsonLdStructuredData } from '@/lib/json-ld-types';
import { buildVerifiedMerchantAggregateRating } from './organization-aggregate-rating';
import type { Review } from './products';
import { escapeHtml, stripHtmlTags } from './sanitize-core';
import { buildLocalBusinessPostalAddress } from './storefront-postal-address';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

/**
 * Generates LocalBusiness schema for merchant storefronts
 * All user-controlled string values are sanitized to prevent XSS attacks.
 * @see https://developers.google.com/search/docs/appearance/structured-data/local-business
 */
export interface LocalBusinessData {
  name: string;
  description?: string;
  url: string;
  logo?: string;
  telephone?: string;
  email?: string;
  country?: string;
  address?: {
    street?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
  };
  geo?: {
    latitude: number;
    longitude: number;
  };
  openingHours?: string[]; // e.g., ["Mo-Fr 09:00-17:00", "Sa 10:00-14:00"]
  priceRange?: string; // e.g., "$$" or "₦₦"
  socialMedia?: Record<string, string>;
  rating?: {
    ratingValue: number;
    reviewCount: number;
  };
  reviews?: Review[];
  trustProfile?: MerchantTrustProfile;
}

/**
 * Generates LocalBusiness schema for merchant storefronts.
 * All user-controlled string values are sanitized to prevent XSS attacks.
 * @see https://developers.google.com/search/docs/appearance/structured-data/local-business
 */
export function generateLocalBusinessSchema(
  business: LocalBusinessData
): JsonLdStructuredData {
  const schema: JsonLdStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: escapeHtml(business.name),
    url: escapeHtml(business.url),
  };

  if (business.description) {
    // Keep JSON-LD description values as plain text (stripped of HTML tags).
    // safeJsonLdStringify handles script-context escaping without emitting &amp;.
    const cleanDescription = stripHtmlTags(business.description).trim();
    if (cleanDescription) {
      schema.description = cleanDescription;
    }
  }

  if (business.logo) {
    const safeLogo = escapeHtml(business.logo);
    schema.logo = safeLogo;
    schema.image = safeLogo;
  }

  const telephone = business.trustProfile?.supportPhone || business.telephone;
  if (telephone) {
    schema.telephone = escapeHtml(telephone);
  }

  const email = business.trustProfile?.supportEmail || business.email;
  if (email) {
    schema.email = escapeHtml(email);
  }

  const address = buildLocalBusinessPostalAddress({
    address: business.address,
    country: business.country,
    registeredAddress: business.trustProfile?.registeredAddress,
    businessAddress: business.trustProfile?.businessAddress,
  });
  if (address) {
    schema.address = address;
  }

  if (business.geo) {
    schema.geo = {
      '@type': 'GeoCoordinates',
      latitude: business.geo.latitude,
      longitude: business.geo.longitude,
    };
  }

  if (business.openingHours) {
    schema.openingHours = business.openingHours.map((h) => escapeHtml(h));
  }

  if (business.priceRange) {
    schema.priceRange = escapeHtml(business.priceRange);
  }

  if (business.socialMedia) {
    const sameAs = filterBrandMatchedSocialProfiles(
      business.name,
      Object.values(business.socialMedia).filter(Boolean)
    ).map((url) => escapeHtml(url));
    if (sameAs.length > 0) {
      schema.sameAs = sameAs;
    }
  }

  const aggregateRating = buildVerifiedMerchantAggregateRating(
    business.rating,
    business.trustProfile
  );
  if (aggregateRating) {
    schema.aggregateRating = aggregateRating;
  }

  if (business.reviews && business.reviews.length > 0) {
    const sortedReviews = [...business.reviews].sort(
      (a, b) => b.reviewRating - a.reviewRating
    );

    schema.review = sortedReviews.map((review) => ({
      '@type': 'Review',
      author: {
        '@type': 'Person',
        name: escapeHtml(review.author),
      },
      datePublished: escapeHtml(review.datePublished),
      reviewBody: escapeHtml(review.reviewBody),
      reviewRating: {
        '@type': 'Rating',
        ratingValue: review.reviewRating,
        bestRating: '5',
        worstRating: '1',
      },
    }));
  }

  return schema;
}
