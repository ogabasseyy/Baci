import type { SeoIndexingDecision } from '@/lib/storefront-seo/seo-indexing-decision';

const GENERIC_SITE_TITLE_PATTERN = /\bofficial\s+online\s+store\b/i;

/**
 * Returns true when the merchant has authored a distinct storefront SEO title
 * instead of leaving it blank or keeping a generic "Official Online Store"
 * placeholder.
 */
export function hasCustomSiteTitle(
  siteTitle: string | null | undefined
): boolean {
  const trimmed = siteTitle?.trim();
  if (!trimmed) {
    return false;
  }
  return !GENERIC_SITE_TITLE_PATTERN.test(trimmed);
}

export type SearchReadinessHref =
  | '/dashboard/settings'
  | '/dashboard/settings#storefront-profile'
  | '/dashboard/products'
  | '/dashboard/categories'
  | '/dashboard/settings/trust';

export type SearchReadinessFindingCode =
  | 'home_not_indexable'
  | 'missing_custom_site_title'
  | 'missing_custom_store_description'
  | 'missing_public_support_contact'
  | 'missing_published_trust_policy'
  | 'empty_active_catalog'
  | 'products_missing_description'
  | 'products_missing_image'
  | 'categories_missing_custom_intro';

export interface SearchReadinessFinding {
  code: SearchReadinessFindingCode;
  count?: number;
  href: SearchReadinessHref;
}

export interface StorefrontSearchReadinessAssessment {
  tier: 'blocked' | 'indexable' | 'enhanced';
  blockers: readonly SearchReadinessFinding[];
  improvements: readonly SearchReadinessFinding[];
}

export interface StorefrontSearchReadinessInput {
  homeDecision: SeoIndexingDecision;
  hasCustomSiteTitle: boolean;
  hasCustomStoreDescription: boolean;
  hasPublicSupportContact: boolean;
  hasPublishedTrustPolicy: boolean;
  activeProductCount: number;
  productsMissingDescriptionCount: number;
  productsMissingImageCount: number;
  categoriesMissingCustomIntroCount: number;
}

export function buildStorefrontSearchReadinessAssessment({
  homeDecision,
  hasCustomSiteTitle: hasCustomTitle,
  hasCustomStoreDescription,
  hasPublicSupportContact,
  hasPublishedTrustPolicy,
  activeProductCount,
  productsMissingDescriptionCount,
  productsMissingImageCount,
  categoriesMissingCustomIntroCount,
}: StorefrontSearchReadinessInput): StorefrontSearchReadinessAssessment {
  const blockers: SearchReadinessFinding[] = [];
  const improvements: SearchReadinessFinding[] = [];
  if (!homeDecision.index) {
    blockers.push({ code: 'home_not_indexable', href: '/dashboard/settings' });
  }
  if (activeProductCount === 0) {
    improvements.push({
      code: 'empty_active_catalog',
      href: '/dashboard/products',
    });
  }
  if (!hasCustomTitle) {
    improvements.push({
      code: 'missing_custom_site_title',
      href: '/dashboard/settings#storefront-profile',
    });
  }
  if (!hasCustomStoreDescription)
    improvements.push({
      code: 'missing_custom_store_description',
      href: '/dashboard/settings#storefront-profile',
    });
  if (!hasPublicSupportContact) {
    improvements.push({
      code: 'missing_public_support_contact',
      href: '/dashboard/settings#storefront-profile',
    });
  }
  if (!hasPublishedTrustPolicy) {
    improvements.push({
      code: 'missing_published_trust_policy',
      href: '/dashboard/settings/trust',
    });
  }
  if (activeProductCount > 0 && productsMissingDescriptionCount > 0) {
    improvements.push({
      code: 'products_missing_description',
      count: productsMissingDescriptionCount,
      href: '/dashboard/products',
    });
  }
  if (activeProductCount > 0 && productsMissingImageCount > 0) {
    improvements.push({
      code: 'products_missing_image',
      count: productsMissingImageCount,
      href: '/dashboard/products',
    });
  }
  if (categoriesMissingCustomIntroCount > 0) {
    improvements.push({
      code: 'categories_missing_custom_intro',
      count: categoriesMissingCustomIntroCount,
      href: '/dashboard/categories',
    });
  }

  return {
    tier: homeDecision.index
      ? improvements.length === 0
        ? 'enhanced'
        : 'indexable'
      : 'blocked',
    blockers,
    improvements,
  };
}
