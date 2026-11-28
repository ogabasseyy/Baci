import '@/app/(storefront)/storefront-pdp.css';
import type { ReactNode } from 'react';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type { MerchantData, RoutingMode } from '@/hooks/merchant/types';
import type { Product } from '@/lib/products';
import { DefaultProductDetailClient } from './default-product-detail-client';

interface DefaultProductPageRendererProps {
  merchant?: MerchantData;
  product: Product;
  routingMode?: RoutingMode;
  semanticSections: ReactNode;
  storeSlug?: string;
}

/**
 * Renders the default product PDP client and semantic sections inside a
 * server-seeded merchant provider so SSR currency formatting stays aligned
 * with the resolved store even before layout bridge hydration runs.
 */
export function DefaultProductPageRenderer({
  merchant,
  product,
  routingMode = 'path',
  semanticSections,
  storeSlug = '',
}: DefaultProductPageRendererProps) {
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
