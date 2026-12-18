import { OGABASSEY_DESCRIPTION } from '@/config/ogabassey';
import type { getRequestScopedMerchant } from '@/lib/cached-data';
import {
  generateLocalBusinessSchema,
  generateOrganizationSchema,
  generateWebSiteSchema,
  type LocalBusinessData,
  type OrganizationData,
} from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { resolveStructuredStoreAddress } from '@/lib/storefront-postal-address';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

export type OgabasseyMerchant = NonNullable<
  Awaited<ReturnType<typeof getRequestScopedMerchant>>
>;

/**
 * Sole export: the organization identity graph for the homepage JSON-LD.
 * Split from OgabasseyHomeDiscoverySection to honor the one-export-per-file
 * rule; the section awaits the category/launch legs and embeds this graph.
 */
export function buildOrganizationGraphSchema(
  merchant: OgabasseyMerchant,
  enrichedTrustProfile?: MerchantTrustProfile
) {
  const baseUrl = buildStoreUrl(merchant);
  const trustProfile =
    enrichedTrustProfile ?? buildMerchantTrustProfile(merchant, baseUrl);
  const description =
    merchant.site_description ||
    merchant.site_tagline ||
    OGABASSEY_DESCRIPTION ||
    `Welcome to ${merchant.business_name}`;
  // Publish only dedicated storefront support contacts — never fall back to
  // personal account `merchant.email` or `merchant.phone` in public JSON-LD.
  const publicEmail =
    trustProfile.supportEmail || merchant.support_email?.trim() || undefined;
  const publicPhone =
    trustProfile.supportPhone || merchant.support_phone?.trim() || undefined;
  const structuredAddress = resolveStructuredStoreAddress({
    registeredAddress:
      trustProfile.registeredAddress ?? merchant.registered_address,
    businessAddress: merchant.business_address,
    country: merchant.country || 'NG',
  });

  const businessData: LocalBusinessData = {
    name: merchant.business_name,
    description,
    url: baseUrl,
    logo: merchant.logo_url || undefined,
    email: publicEmail,
    telephone: publicPhone,
    country: merchant.country || 'NG',
    address: structuredAddress,
    socialMedia:
      Object.keys(trustProfile.socialLinks).length > 0
        ? trustProfile.socialLinks
        : undefined,
    trustProfile,
  };

  const organizationData: OrganizationData = {
    name: merchant.business_name,
    description,
    url: baseUrl,
    logo: merchant.logo_url || undefined,
    email: publicEmail,
    telephone: publicPhone,
    country: merchant.country || 'NG',
    socialMedia:
      Object.keys(trustProfile.socialLinks).length > 0
        ? trustProfile.socialLinks
        : undefined,
    trustProfile,
  };

  const organizationSchema = generateOrganizationSchema(organizationData);
  const localBusinessSchema = structuredAddress
    ? generateLocalBusinessSchema(businessData)
    : null;
  const webSiteSchema = generateWebSiteSchema(
    merchant.business_name,
    baseUrl,
    `${baseUrl}/search?q={search_term_string}`
  );

  return {
    '@context': 'https://schema.org',
    '@graph': [organizationSchema, localBusinessSchema, webSiteSchema]
      .filter(Boolean)
      .map((schema) => {
        const { '@context': _, ...rest } = schema as Record<string, unknown>;
        return rest;
      }),
  };
}
