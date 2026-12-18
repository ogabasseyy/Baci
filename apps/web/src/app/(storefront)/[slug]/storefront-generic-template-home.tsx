import type { ReactNode } from 'react';
import { AnalyticsProvider } from '@/components/analytics/analytics-provider';
import type { V2ThemeMode } from '@/components/storefront/ogabassey/providers/v2-theme-context';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import type { CachedMerchant } from '@/lib/cached-data';
import { toTemplateMerchantData } from '@/lib/merchant-template-data';
import type { Product } from '@/lib/products';
import type { TemplateComponents } from '@/templates/registry';

interface RenderStorefrontGenericTemplateHomeInput {
  categories: { name: string; slug: string }[];
  discoveryLinksSection: ReactNode;
  genericComponentsPromise: Promise<TemplateComponents | null>;
  homepageSchema: ReactNode;
  initialTheme?: V2ThemeMode;
  merchant: CachedMerchant;
  merchantProducts: Product[];
  onMissingTemplate: (context: {
    merchantId: string;
    merchantTemplateId?: string | null;
    resolvedTemplateId: string;
  }) => void;
  onTemplateError: (context: {
    error: unknown;
    merchantId: string;
    templateId: string;
  }) => void;
  pathPrefix: string;
  templateId: string;
}

/**
 * Server-renders a non-Ogabassey registry template home wrapped in SSR
 * merchant and routing context. Returns `null` when template loading fails
 * or yields no component set so the caller can render the default wrapper.
 */
export async function renderStorefrontGenericTemplateHome({
  categories,
  discoveryLinksSection,
  genericComponentsPromise,
  homepageSchema,
  initialTheme,
  merchant,
  merchantProducts,
  onMissingTemplate,
  onTemplateError,
  pathPrefix,
  templateId,
}: RenderStorefrontGenericTemplateHomeInput): Promise<ReactNode | null> {
  let TemplateHome: TemplateComponents['Home'] | null = null;
  let templateMerchant: ReturnType<typeof toTemplateMerchantData> | null = null;

  try {
    const components = await genericComponentsPromise;

    if (components) {
      TemplateHome = components.Home;
      templateMerchant = toTemplateMerchantData(merchant);
    } else {
      onMissingTemplate({
        merchantId: merchant.id,
        merchantTemplateId: merchant.template_id,
        resolvedTemplateId: templateId,
      });
    }
  } catch (error) {
    onTemplateError({
      error,
      merchantId: merchant.id,
      templateId,
    });
    console.error('Failed to server-render storefront template:', {
      merchantId: merchant.id,
      templateId,
      error,
    });
    TemplateHome = null;
    templateMerchant = null;
  }

  if (!TemplateHome || !templateMerchant) {
    return null;
  }

  return (
    <>
      {homepageSchema}
      <AnalyticsProvider />
      <StorefrontMerchantProvider
        initialMerchant={templateMerchant}
        initialRoutingMode={pathPrefix === '' ? 'domain' : 'path'}
        navigationCategories={categories}
        slug={merchant.slug}
      >
        <TemplateHome
          storeSlug={merchant.slug}
          merchant={templateMerchant}
          products={merchantProducts}
          categories={categories}
          isPreview={false}
          initialTheme={initialTheme}
        />
      </StorefrontMerchantProvider>
      {discoveryLinksSection}
    </>
  );
}
