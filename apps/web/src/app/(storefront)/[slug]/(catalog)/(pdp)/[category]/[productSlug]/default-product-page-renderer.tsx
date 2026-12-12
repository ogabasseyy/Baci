import type { ReactNode } from 'react';
import type { MerchantData, RoutingMode } from '@/hooks/merchant/types';
import type { Product } from '@/lib/products';
import { DefaultProductPageClientEntry } from './default-product-page-client-entry';

interface DefaultProductPageRendererProps {
  merchant?: MerchantData;
  product: Product;
  routingMode?: RoutingMode;
  semanticSections: ReactNode;
  storeSlug?: string;
}

/**
 * Renders the default product PDP client and semantic sections inside a lazy
 * client boundary so SSR semantic sections stay intact without adding
 * non-Ogabassey client providers to shared initial PDP bundles.
 */
export function DefaultProductPageRenderer({
  merchant,
  product,
  routingMode = 'path',
  semanticSections,
  storeSlug = '',
}: DefaultProductPageRendererProps) {
  return (
    <DefaultProductPageClientEntry
      merchant={merchant}
      product={product}
      routingMode={routingMode}
      semanticSections={semanticSections}
      storeSlug={storeSlug}
    />
  );
}
