import { filterBrandMatchedSocialProfiles } from '@/lib/brand-matched-social-profiles';
import type { JsonLdStructuredData } from '@/lib/json-ld-types';
import { buildVerifiedMerchantAggregateRating } from './organization-aggregate-rating';
import type { Review } from './products';
import { stripHtmlTags } from './sanitize-core';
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
 * Returns raw JSON-LD strings; `safeJsonLdStringify` handles script-context
 * escaping at render time so `&` and apostrophes are not double-encoded.
 * @see https://developers.google.com/search/docs/appearance/structured-data/local-business
 */
export function generateLocalBusinessSchema(
  business: LocalBusinessData
): JsonLdStructuredData {
  const schema: JsonLdStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: business.name,
    url: business.url,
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
    schema.logo = business.logo;
    schema.image = business.logo;
  }

  const telephone = business.trustProfile?.supportPhone || business.telephone;
  if (telephone) {
    schema.telephone = telephone;
  }

  const email = business.trustProfile?.supportEmail || business.email;
  if (email) {
    schema.email = email;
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
    schema.openingHours = [...business.openingHours];
  }

  if (business.priceRange) {
    schema.priceRange = business.priceRange;
  }

  const rawSocialUrls = [
    ...Object.values(business.trustProfile?.socialLinks ?? {}),
    ...Object.values(business.socialMedia ?? {}),
  ].filter(Boolean);
  if (rawSocialUrls.length > 0) {
    const sameAs = filterBrandMatchedSocialProfiles(
      business.name,
      rawSocialUrls
    );
    if (sameAs.length > 0) {
      schema.sameAs = sameAs;
    }
  }

  const reviewAuthority = business.trustProfile?.merchantReviewAuthority;
  const googleMapsUrl =
    reviewAuthority?.googleMapsUrl ||
    (reviewAuthority?.placeId
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(business.name)}&query_place_id=${encodeURIComponent(reviewAuthority.placeId)}`
      : undefined);
  if (googleMapsUrl) {
    schema.hasMap = googleMapsUrl;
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
        name: review.author,
      },
      datePublished: review.datePublished,
      reviewBody: stripHtmlTags(review.reviewBody).trim(),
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
