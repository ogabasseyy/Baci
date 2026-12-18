import type { ReactNode } from 'react';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type { CachedMerchant } from '@/lib/cached-data';
import { toTemplateMerchantData } from '@/lib/merchant-template-data';
import { isDomainIdentifier } from '@/lib/validation';

interface CheckoutMerchantShellProps {
  children: ReactNode;
  merchant: CachedMerchant;
  storeSlug: string;
}

/**
 * Seeds server-resolved merchant and routing context into the checkout subtree
 * so delivery eligibility, theme colors, and navigation match the tenant before
 * the root layout bridge hydrates.
 */
export function CheckoutMerchantShell({
  children,
  merchant,
  storeSlug,
}: CheckoutMerchantShellProps) {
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
