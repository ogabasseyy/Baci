import type { ReactNode } from 'react';
import type { V2ThemeMode } from '@/components/storefront/ogabassey/providers/v2-theme-context';
import { StorefrontPageSkeleton } from '@/components/ui/skeletons';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type { CachedMerchant } from '@/lib/cached-data';
import { toTemplateMerchantData } from '@/lib/merchant-template-data';
import type { Product } from '@/lib/products';

interface StorefrontFallbackHomeProps {
  categories: { name: string; slug: string }[];
  discoveryLinksSection: ReactNode;
  homepageSchema: ReactNode;
  initialTheme?: V2ThemeMode;
  merchant: CachedMerchant;
  merchantProducts: Product[];
  pathPrefix: string;
}

/**
 * Renders the default storefront fallback wrapper inside an SSR-seeded
 * `StorefrontMerchantProvider` when no specialized template handles home.
 */
export async function renderStorefrontFallbackHome({
  categories,
  discoveryLinksSection,
  homepageSchema,
  initialTheme,
  merchant,
  merchantProducts,
  pathPrefix,
}: StorefrontFallbackHomeProps) {
  const { StorefrontWrapper } = await import('./storefront-wrapper');

  return (
    <>
      {homepageSchema}
      <StorefrontMerchantProvider
        initialMerchant={toTemplateMerchantData(merchant)}
        initialRoutingMode={pathPrefix === '' ? 'domain' : 'path'}
        navigationCategories={categories}
        slug={merchant.slug}
      >
        <StorefrontWrapper
          fallback={<StorefrontPageSkeleton />}
          products={merchantProducts}
          categories={categories}
          initialTheme={initialTheme}
        />
      </StorefrontMerchantProvider>
      {discoveryLinksSection}
    </>
  );
}
