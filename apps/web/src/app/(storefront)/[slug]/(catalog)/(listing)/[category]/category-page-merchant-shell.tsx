import type { ReactNode } from 'react';
import type { MerchantData } from '@/hooks/merchant/types';
import type { CachedMerchant } from '@/lib/cached-data';
import { isDomainIdentifier } from '@/lib/validation';
import { CategoryPageMerchantFallbackProvider } from './category-page-merchant-fallback-provider';

interface CategoryPageMerchantShellProps {
  children: ReactNode;
  merchant: CachedMerchant;
  storeSlug: string;
}

/**
 * 7-field SSR fallback contract: keeps only identity, routing, and currency
 * fields (`id`, `user_id`, `business_name`, `business_type`, `slug`, `country`,
 * `payout_currency`) across the Server -> Client boundary while outer shell
 * hydration fills in full branding, feature flags, and navigation state.
 * Audited SSR/pre-hydration category descendants (`CategoryPage`,
 * `ProductCard`, `CategoryRecentCarousel`, and `useCurrency()`) read only
 * `basePath`/`slug`/`country`/`payout_currency`; none read `loading`,
 * `feature_settings`, `custom_domain`, `brand_colors`, or
 * `navigationCategories` before the outer `shellSnapshot` hydrates.
 */
function toCategoryShellMerchantData(merchant: CachedMerchant): MerchantData {
  return {
    id: merchant.id,
    user_id: '',
    business_name: merchant.business_name,
    business_type: merchant.business_type,
    slug: merchant.slug,
    country: merchant.country,
    payout_currency: merchant.payout_currency,
  };
}

/**
 * Seeds minimal server-resolved merchant and routing context around category
 * listings so SSR product cards and carousels preserve tenant path prefixes
 * without duplicating or permanently shadowing the full template merchant snapshot.
 */
export function CategoryPageMerchantShell({
  children,
  merchant,
  storeSlug,
}: CategoryPageMerchantShellProps) {
  return (
    <CategoryPageMerchantFallbackProvider
      fallbackMerchant={toCategoryShellMerchantData(merchant)}
      fallbackRoutingMode={isDomainIdentifier(storeSlug) ? 'domain' : 'path'}
      fallbackSlug={merchant.slug || storeSlug}
    >
      {children}
    </CategoryPageMerchantFallbackProvider>
  );
}
