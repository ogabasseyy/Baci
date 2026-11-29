import type { ReactNode } from 'react';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type { CachedMerchant } from '@/lib/cached-data';
import { toTemplateMerchantData } from '@/lib/merchant-template-data';
import { isDomainIdentifier } from '@/lib/validation';

interface CategoryPageMerchantShellProps {
  children: ReactNode;
  merchant: CachedMerchant;
  storeSlug: string;
}

/**
 * Seeds server-resolved merchant and routing context around category listings
 * so SSR product cards and carousels preserve tenant path prefixes before the
 * root layout bridge hydrates.
 */
export function CategoryPageMerchantShell({
  children,
  merchant,
  storeSlug,
}: CategoryPageMerchantShellProps) {
  return (
    <StorefrontMerchantProvider
      initialMerchant={toTemplateMerchantData(merchant)}
      initialRoutingMode={isDomainIdentifier(storeSlug) ? 'domain' : 'path'}
      slug={merchant.slug || storeSlug}
    >
      {children}
    </StorefrontMerchantProvider>
  );
}
