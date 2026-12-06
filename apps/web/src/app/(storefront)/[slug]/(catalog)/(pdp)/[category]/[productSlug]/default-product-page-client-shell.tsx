'use client';

import type { ReactNode } from 'react';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type { MerchantData, RoutingMode } from '@/hooks/merchant/types';
import type { Product } from '@/lib/products';
import { DefaultProductDetailClient } from './default-product-detail-client';

export interface DefaultProductPageClientShellProps {
  merchant?: MerchantData;
  product: Product;
  routingMode?: RoutingMode;
  semanticSections: ReactNode;
  storeSlug?: string;
}

/**
 * Keeps the default product client and its merchant provider inside one lazy
 * boundary so non-Ogabassey PDP code is omitted from eager route scripts.
 */
export function DefaultProductPageClientShell({
  merchant,
  product,
  routingMode = 'path',
  semanticSections,
  storeSlug = '',
}: DefaultProductPageClientShellProps) {
  const content = (
    <>
      <DefaultProductDetailClient product={product} />
      {semanticSections}
    </>
  );

  if (!merchant) {
    return content;
  }

  return (
    <StorefrontMerchantProvider
      initialMerchant={merchant}
      initialRoutingMode={routingMode}
      slug={merchant.slug || storeSlug}
    >
      {content}
    </StorefrontMerchantProvider>
  );
}
