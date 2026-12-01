import type { ReactNode } from 'react';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type { MerchantData } from '@/hooks/merchant/types';
import type { CachedMerchant } from '@/lib/cached-data';
import { isDomainIdentifier } from '@/lib/validation';

interface CategoryPageMerchantShellProps {
  children: ReactNode;
  merchant: CachedMerchant;
  storeSlug: string;
}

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
 * without duplicating the full template merchant snapshot in Flight data.
 */
export function CategoryPageMerchantShell({
  children,
  merchant,
  storeSlug,
}: CategoryPageMerchantShellProps) {
  return (
    <StorefrontMerchantProvider
      initialMerchant={toCategoryShellMerchantData(merchant)}
      initialRoutingMode={isDomainIdentifier(storeSlug) ? 'domain' : 'path'}
      slug={merchant.slug || storeSlug}
    >
      {children}
    </StorefrontMerchantProvider>
  );
}
