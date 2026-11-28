import { deriveProductImageData } from '@baci/shared/lib';
import { headers } from 'next/headers';
import Link from 'next/link';
import { Suspense } from 'react';
import { resolveStorefrontTemplateId } from '@/app/(storefront)/[slug]/resolve-storefront-template';
import { AnalyticsProvider } from '@/components/analytics/analytics-provider';
import { JsonLd } from '@/components/seo/json-ld';
import { OGABASSEY_HOME_SCHEMA_PRODUCT_LIMIT } from '@/components/storefront/ogabassey/config/products';
import type { V2ThemeMode } from '@/components/storefront/ogabassey/providers/v2-theme-context';
import { StorefrontPageSkeleton } from '@/components/ui/skeletons';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import { getStorefrontNavigationCategories } from '@/lib/cached-categories';
import {
  type CachedMerchant,
  getCachedStorefrontHomeProducts,
} from '@/lib/cached-data';
import { toTemplateMerchantData } from '@/lib/merchant-template-data';
import type { Product } from '@/lib/products';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { asRoute } from '@/lib/routes';
import {
  generateCollectionPageSchema,
  generateMetaDescription,
  getProductUrl,
} from '@/lib/seo-utils';
import { buildRequestScopedStoreUrl } from '@/lib/store-url';
import { canonicalizeCategorySlug } from '@/lib/storefront-canonical-url';
import type { TemplateComponents } from '@/templates/registry';

interface StorefrontContentProps {
  merchant: CachedMerchant;
  initialTheme?: V2ThemeMode;
}

interface ErrorReporter {
  captureException?: (
    error: unknown,
    context?: {
      extra?: Record<string, unknown>;
      tags?: Record<string, string>;
    }
  ) => void;
}

/**
 * Retrieve the global error reporter if one has been registered.
 * `__BACI_ERROR_REPORTER__` is an opt-in integration point: external
 * monitoring SDKs (e.g. Sentry) can attach a reporter at runtime.
 * When no reporter is registered, `getErrorReporter()` returns `null`
 * and all downstream callers gracefully skip reporting.
 */
function getErrorReporter(): ErrorReporter | null {
  const globalReporter = (
    globalThis as typeof globalThis & {
      __BACI_ERROR_REPORTER__?: ErrorReporter;
    }
  ).__BACI_ERROR_REPORTER__;

  return globalReporter?.captureException ? globalReporter : null;
}

function reportTemplateRenderFailure(context: {
  error: unknown;
  merchantId: string;
  templateId: string;
}) {
  const errorReporter = getErrorReporter();

  if (!errorReporter) {
    return;
  }

  errorReporter.captureException?.(context.error, {
    tags: {
      merchantId: context.merchantId,
      templateId: context.templateId,
    },
    extra: {
      merchantId: context.merchantId,
      templateId: context.templateId,
      source: 'storefront-template-render',
    },
  });
}

function warnMissingTemplate(context: {
  merchantId: string;
  merchantTemplateId?: string | null;
  resolvedTemplateId: string;
}) {
  console.warn(
    'Storefront template not found, falling back to default storefront:',
    {
      merchantId: context.merchantId,
      merchantTemplateId: context.merchantTemplateId,
      resolvedTemplateId: context.resolvedTemplateId,
    }
  );
}

async function loadGenericTemplateComponents(templateId: string) {
  const { getTemplate } = await import('@/templates/registry');
  const template = getTemplate(templateId);

  if (!template) {
    return null;
  }

  return template.getComponents();
}

async function loadOgabasseyHomeTemplateModules() {
  const [{ OgabasseyHomePage }, { createOgabasseyHomeProductFeed }] =
    await Promise.all([
      import('@/components/storefront/ogabassey/pages/home'),
      import('@/components/storefront/ogabassey/home-product-feed'),
    ]);

  return {
    createOgabasseyHomeProductFeed,
    OgabasseyHomePage,
  };
}

type OgabasseyHomeTemplateModules = Awaited<
  ReturnType<typeof loadOgabasseyHomeTemplateModules>
>;

type StorefrontHomeCategory = NonNullable<Product['categories']>;

type StorefrontHomeProductCategory =
  | StorefrontHomeCategory
  | StorefrontHomeCategory[]
  | null;

type StorefrontHomeProductCategoryJoin = {
  categories?: StorefrontHomeProductCategory;
};

type StorefrontHomeProductRow = {
  brand?: string | null;
  category?: string | null;
  category_id?: string | null;
  category_slug?: string | null;
  categories?: StorefrontHomeProductCategory;
  compare_at_price?: number | null;
  condition?: Product['condition'] | null;
  description?: string | null;
  gtin?: string | null;
  id?: string;
  image?: string | null;
  imageHint?: string | null;
  imageLarge?: string | null;
  images?: Product['images'] | null;
  low_stock_threshold?: number | null;
  manage_stock?: boolean | null;
  mpn?: string | null;
  name?: string;
  price?: number | string | null;
  product_categories?: StorefrontHomeProductCategoryJoin[] | null;
  sku?: string | null;
  slug?: string | null;
  status?: Product['status'] | null;
  stock?: number | null;
  stock_quantity?: number | null;
  updated_at?: string | null;
};

function getFirstStorefrontHomeCategory(
  category: StorefrontHomeProductCategory | undefined
): StorefrontHomeCategory | null {
  if (!category) {
    return null;
  }

  return Array.isArray(category) ? (category[0] ?? null) : category;
}

async function renderDefaultStorefrontWrapper({
  categories,
  initialTheme,
  merchantProducts,
}: {
  categories: { name: string; slug: string }[];
  initialTheme?: V2ThemeMode;
  merchantProducts: Product[];
}) {
  const { StorefrontWrapper } = await import('./storefront-wrapper');

  return (
    <StorefrontWrapper
      products={merchantProducts}
      categories={categories}
      initialTheme={initialTheme}
    />
  );
}

/**
 * Async Server Component that handles the heavy data fetching.
 * This component streams after the page shell is sent.
 * Wrapped in Suspense in the parent page.tsx.
 */
export async function StorefrontContent({
  merchant,
  initialTheme,
}: StorefrontContentProps) {
  // Resolve template early so we can start loading components in parallel with data fetches
  const templateId = resolveStorefrontTemplateId(
    merchant.template_id,
    merchant.business_type
  );
  const isOgabasseyTemplate = templateId === OGABASSEY_TEMPLATE_ID;
  const ogabasseyHomeTemplatePromise = isOgabasseyTemplate
    ? loadOgabasseyHomeTemplateModules().catch((error) => {
        reportTemplateRenderFailure({
          error,
          merchantId: merchant.id,
          templateId,
        });
        console.error('Failed to load OgaBassey storefront template:', {
          merchantId: merchant.id,
          templateId,
          error,
        });
        return null;
      })
    : null;
  const genericComponentsPromise =
    templateId && !isOgabasseyTemplate
      ? loadGenericTemplateComponents(templateId).catch((error) => {
          reportTemplateRenderFailure({
            error,
            merchantId: merchant.id,
            templateId,
          });
          console.error('Failed to load storefront template components:', {
            merchantId: merchant.id,
            templateId,
            error,
          });
          return null;
        })
      : null;

  const usesOgabasseyRecentHomeSort =
    isOgabasseyTemplate && merchant.id === OGABASSEY_MERCHANT_ID;
  const productsPromise = usesOgabasseyRecentHomeSort
    ? getCachedStorefrontHomeProducts(merchant.id, 'recent')
    : getCachedStorefrontHomeProducts(merchant.id);

  // Parallel data fetching — products still use the remote cache; navigation
  // categories read locally per-request (PR4a demoted them off the remote
  // handler).
  const [products, categories] = await Promise.all([
    productsPromise,
    getStorefrontNavigationCategories(merchant.id),
  ]);

  const headersList = await headers();
  const pathPrefix =
    headersList.has('x-custom-domain') || headersList.has('x-merchant-slug')
      ? ''
      : `/${merchant.slug}`;

  // Transform products to match expected interface. Prefer the direct
  // category_id join when present because PDP URLs canonicalize through that
  // category; fall back to the legacy many-to-many relation for older rows.
  const homeProductRows = (products ?? []) as StorefrontHomeProductRow[];
  const merchantProducts: Product[] = homeProductRows.map(
    (product): Product => {
      const directCategory = getFirstStorefrontHomeCategory(product.categories);
      const legacyCategory = getFirstStorefrontHomeCategory(
        product.product_categories?.[0]?.categories
      );
      const category = directCategory ?? legacyCategory;
      const { image: primaryImage } = deriveProductImageData({
        image: product.image,
        images: product.images ?? [],
      });

      const { product_categories: _productCategories, ...productFields } =
        product;

      return {
        ...productFields,
        brand: product.brand ?? '',
        categories: category,
        category: product.category ?? undefined,
        category_id: product.category_id ?? undefined,
        category_slug:
          typeof category?.slug === 'string'
            ? category.slug
            : (product.category_slug ?? undefined),
        compare_at_price: product.compare_at_price ?? undefined,
        condition: product.condition ?? undefined,
        description: product.description ?? '',
        gtin: product.gtin ?? '',
        id: product.id ?? '',
        image: primaryImage,
        imageHint: product.imageHint ?? '',
        imageLarge: product.imageLarge ?? primaryImage,
        images: product.images ?? undefined,
        low_stock_threshold: product.low_stock_threshold ?? undefined,
        manage_stock: product.manage_stock ?? false,
        mpn: product.mpn ?? '',
        name: product.name ?? '',
        price: Number(product.price ?? 0),
        sku: product.sku ?? undefined,
        slug: product.slug ?? undefined,
        status: product.status ?? 'active',
        stock: product.stock ?? product.stock_quantity ?? 0,
      };
    }
  );
  const baseUrl = buildRequestScopedStoreUrl(merchant, headersList);
  const merchantCurrency = resolveMerchantCurrencyConfig(merchant);
  const schemaProducts = isOgabasseyTemplate
    ? merchantProducts.slice(0, OGABASSEY_HOME_SCHEMA_PRODUCT_LIMIT)
    : merchantProducts;
  const homeCollectionSchema =
    schemaProducts.length > 0
      ? generateCollectionPageSchema({
          name: `${merchant.business_name} featured products`,
          description: generateMetaDescription(
            merchant.site_description ||
              merchant.site_tagline ||
              `Featured products from ${merchant.business_name}.`
          ),
          url: baseUrl,
          products: schemaProducts,
          merchantName: merchant.business_name,
          currency: merchantCurrency.code,
        })
      : null;
  // Key each discovery link by its canonicalized slug (lowercase + trim only)
  // so case/whitespace duplicates collapse without affecting merchant-defined
  // slug shapes such as `home-and-garden` vs `home_and_garden`.
  const categoryDiscoveryLinks = Array.from(
    new Map(
      (categories || [])
        .map((category) => {
          const canonicalSlug = canonicalizeCategorySlug(category.slug);
          if (!canonicalSlug) return null;
          return [canonicalSlug, { ...category, slug: canonicalSlug }] as const;
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    ).values()
  ).slice(0, 20);
  const productDiscoveryLinks = merchantProducts
    // Skip legacy rows with missing slugs — getProductUrl would derive an
    // unresolvable slug from the name, generating 404s in discovery links.
    .filter((product) => product.slug?.trim())
    .map((product) => {
      const canonicalCategorySlug = canonicalizeCategorySlug(
        product.category_slug
      );
      const path = getProductUrl({
        id: String(product.id),
        name: product.name,
        slug: product.slug,
        category: product.category,
        categories: product.categories,
        category_slug: canonicalCategorySlug ?? undefined,
      });
      return {
        id: String(product.id),
        name: product.name,
        href: path,
      };
    })
    .slice(0, 24);

  const homepageSchema = homeCollectionSchema ? (
    <JsonLd data={homeCollectionSchema} />
  ) : null;
  const discoveryLinksSection = (
    <section
      aria-label="Storefront discovery links"
      className="mx-auto mt-8 max-w-[1400px] px-4 md:px-6"
    >
      <div className="rounded-2xl border border-store-background-text/10 bg-store-background p-5">
        <h2 className="text-sm font-semibold uppercase tracking-[0.08em] text-store-background-text/70">
          Browse Popular Sections
        </h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link
            className="rounded-full border border-store-background-text/15 px-3 py-1.5 text-xs font-medium text-store-background-text/80 transition-colors hover:border-store-primary hover:text-store-primary"
            href={asRoute(`${pathPrefix}/products`)}
            prefetch={false}
          >
            All Products
          </Link>
          {merchant.feature_settings?.blog_enabled ? (
            <Link
              className="rounded-full border border-store-background-text/15 px-3 py-1.5 text-xs font-medium text-store-background-text/80 transition-colors hover:border-store-primary hover:text-store-primary"
              href={asRoute(`${pathPrefix}/blog`)}
              prefetch={false}
            >
              Blog
            </Link>
          ) : null}
          {categoryDiscoveryLinks.map((category) => (
            <Link
              key={category.slug}
              className="rounded-full border border-store-background-text/15 px-3 py-1.5 text-xs font-medium text-store-background-text/80 transition-colors hover:border-store-primary hover:text-store-primary"
              href={asRoute(`${pathPrefix}/${category.slug}`)}
              prefetch={false}
            >
              {category.name}
            </Link>
          ))}
        </div>

        {productDiscoveryLinks.length > 0 && (
          <>
            <h3 className="mt-5 text-xs font-semibold uppercase tracking-[0.08em] text-store-background-text/75">
              Featured Product Links
            </h3>
            <ul className="mt-2 grid gap-1 md:grid-cols-2 lg:grid-cols-3">
              {productDiscoveryLinks.map((link) => (
                <li key={link.id}>
                  <Link
                    className="text-xs text-store-primary underline-offset-4 hover:underline"
                    href={asRoute(`${pathPrefix}${link.href}`)}
                    prefetch={false}
                  >
                    {link.name}
                  </Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );

  if (templateId) {
    if (isOgabasseyTemplate) {
      // Only data work happens inside try/catch: errors thrown while React
      // renders the JSX would never be caught here anyway, so the JSX is
      // constructed outside the try block.
      let ogabasseyHomeProducts: ReturnType<
        OgabasseyHomeTemplateModules['createOgabasseyHomeProductFeed']
      > | null = null;
      let OgabasseyHome:
        | OgabasseyHomeTemplateModules['OgabasseyHomePage']
        | null = null;

      try {
        const ogabasseyHomeTemplateModules = await ogabasseyHomeTemplatePromise;

        if (ogabasseyHomeTemplateModules) {
          ogabasseyHomeProducts =
            ogabasseyHomeTemplateModules.createOgabasseyHomeProductFeed(
              merchantProducts,
              merchantCurrency
            );
          OgabasseyHome = ogabasseyHomeTemplateModules.OgabasseyHomePage;
        }
      } catch (error) {
        reportTemplateRenderFailure({
          error,
          merchantId: merchant.id,
          templateId,
        });
        console.error('Failed to server-render storefront template:', {
          merchantId: merchant.id,
          templateId,
          error,
        });
        ogabasseyHomeProducts = null;
        OgabasseyHome = null;
      }

      if (OgabasseyHome && ogabasseyHomeProducts) {
        return (
          <>
            {homepageSchema}
            <AnalyticsProvider />
            <OgabasseyHome
              basePath={pathPrefix}
              storeSlug={merchant.slug}
              products={ogabasseyHomeProducts}
              categories={categories || []}
            />
            {discoveryLinksSection}
          </>
        );
      }
    } else if (genericComponentsPromise) {
      let TemplateHome: TemplateComponents['Home'] | null = null;
      let templateMerchant: ReturnType<typeof toTemplateMerchantData> | null =
        null;

      try {
        const components: TemplateComponents | null =
          await genericComponentsPromise;

        if (components) {
          TemplateHome = components.Home;
          templateMerchant = toTemplateMerchantData(merchant);
        } else {
          warnMissingTemplate({
            merchantId: merchant.id,
            merchantTemplateId: merchant.template_id,
            resolvedTemplateId: templateId,
          });
        }
      } catch (error) {
        reportTemplateRenderFailure({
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

      const routingMode = pathPrefix === '' ? 'domain' : 'path';

      if (TemplateHome && templateMerchant) {
        return (
          <>
            {homepageSchema}
            <AnalyticsProvider />
            <StorefrontMerchantProvider
              initialMerchant={templateMerchant}
              initialRoutingMode={routingMode}
              navigationCategories={categories || []}
              slug={merchant.slug}
            >
              <TemplateHome
                storeSlug={merchant.slug}
                merchant={templateMerchant}
                products={merchantProducts}
                categories={categories || []}
                isPreview={false}
                initialTheme={initialTheme}
              />
            </StorefrontMerchantProvider>
            {discoveryLinksSection}
          </>
        );
      }
    } else {
      warnMissingTemplate({
        merchantId: merchant.id,
        merchantTemplateId: merchant.template_id,
        resolvedTemplateId: templateId,
      });
    }
  }

  return (
    <>
      {homepageSchema}
      <StorefrontMerchantProvider
        initialMerchant={toTemplateMerchantData(merchant)}
        initialRoutingMode={pathPrefix === '' ? 'domain' : 'path'}
        navigationCategories={categories || []}
        slug={merchant.slug}
      >
        {
          await renderDefaultStorefrontWrapper({
            merchantProducts,
            categories: categories || [],
            initialTheme,
          })
        }
      </StorefrontMerchantProvider>
      {discoveryLinksSection}
    </>
  );
}

/**
 * Wrapper component with Suspense for streaming
 */
export function StreamingStorefrontContent(props: StorefrontContentProps) {
  return (
    <Suspense fallback={<StorefrontPageSkeleton />}>
      <StorefrontContent {...props} />
    </Suspense>
  );
}
