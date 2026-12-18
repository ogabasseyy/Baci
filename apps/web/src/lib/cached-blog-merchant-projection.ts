import type { CachedMerchant } from '@/lib/cached-data';

type BlogMerchantProjectionVariant = 'post' | 'listing' | 'author';

type CachedBlogMerchantBase = {
  id: CachedMerchant['id'];
  business_name: CachedMerchant['business_name'];
  slug: CachedMerchant['slug'];
  logo_url: CachedMerchant['logo_url'];
  custom_domain: CachedMerchant['custom_domain'];
  is_published?: boolean;
};

type CachedBlogPostMerchant = CachedBlogMerchantBase & {
  country: CachedMerchant['country'];
  payout_currency: CachedMerchant['payout_currency'];
  social_media: CachedMerchant['social_media'];
};

type CachedBlogListingMerchant = CachedBlogMerchantBase & {
  template_id: CachedMerchant['template_id'];
  country: CachedMerchant['country'];
  social_media: CachedMerchant['social_media'];
  storefront_brand_settings?: CachedMerchant['storefront_brand_settings'];
};

/**
 * Projects public merchant fields for blog post, listing, and author caches
 * while preserving the omitted-vs-boolean `is_published` contract.
 */
export function projectCachedBlogMerchant(
  merchant: CachedMerchant,
  variant: 'post'
): CachedBlogPostMerchant;
export function projectCachedBlogMerchant(
  merchant: CachedMerchant,
  variant: 'listing'
): CachedBlogListingMerchant;
export function projectCachedBlogMerchant(
  merchant: CachedMerchant,
  variant: 'author'
): CachedBlogMerchantBase;
export function projectCachedBlogMerchant(
  merchant: CachedMerchant,
  variant: BlogMerchantProjectionVariant
): CachedBlogMerchantBase | CachedBlogPostMerchant | CachedBlogListingMerchant {
  const base: CachedBlogMerchantBase = {
    id: merchant.id,
    business_name: merchant.business_name,
    slug: merchant.slug,
    logo_url: merchant.logo_url,
    custom_domain: merchant.custom_domain,
    ...(typeof merchant.is_published === 'boolean'
      ? { is_published: merchant.is_published }
      : {}),
  };

  if (variant === 'author') {
    return base;
  }

  if (variant === 'post') {
    return {
      ...base,
      country: merchant.country,
      payout_currency: merchant.payout_currency,
      social_media: merchant.social_media,
    };
  }

  return {
    ...base,
    template_id: merchant.template_id,
    country: merchant.country,
    social_media: merchant.social_media,
    ...(merchant.storefront_brand_settings !== undefined
      ? { storefront_brand_settings: merchant.storefront_brand_settings }
      : {}),
  };
}
