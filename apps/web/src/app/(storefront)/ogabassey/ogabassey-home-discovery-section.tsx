import { resolveCatalogProductAvailability } from '@baci/shared/lib/product-inventory';
import { selectLaunchProducts } from '@baci/shared/storefront';
import Link from 'next/link';
import { mapHomeProductsToTemplateProducts } from '@/app/(storefront)/ogabassey/ogabassey-home-product-adapter';
import { JsonLd } from '@/components/seo/json-ld';
import {
  OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT,
  OGABASSEY_HOME_SCHEMA_PRODUCT_LIMIT,
} from '@/components/storefront/ogabassey/config/products';
import type { CategoryNavItem } from '@/lib/cached-categories';
import type { StorefrontHomeProduct } from '@/lib/cached-data';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { asRoute } from '@/lib/routes';
import {
  generateCollectionPageSchema,
  generateMetaDescription,
  getProductUrl,
} from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { OGABASSEY_ENTITY } from '@/lib/storefront/ogabassey-entity';
import { canonicalizeCategorySlug } from '@/lib/storefront-canonical-url';
import { buildStorefrontHomeSemanticGraph } from '@/lib/storefront-home-semantic-graph';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { enrichMerchantReviewAuthority } from '@/lib/storefront-trust/enrich-merchant-review-authority';
import type { loadOgabasseyLaunchProducts } from './ogabassey-home-launch-products';
import {
  buildOrganizationGraphSchema,
  type OgabasseyMerchant,
} from './ogabassey-home-organization-schema';

export interface OgabasseyHomeDiscoverySectionProps {
  merchant: OgabasseyMerchant;
  pathPrefix: string;
  productsPromise: Promise<StorefrontHomeProduct[]>;
  /**
   * Fail-open upstream (degrades to an empty nav for the request), so
   * awaiting it here only delays enrichment links and JSON-LD — never the
   * product grid, which streams from its own boundary.
   */
  categoriesPromise: Promise<CategoryNavItem[]>;
  /**
   * Best-effort upstream (never rejects; a feed failure resolves to an empty
   * list), so a launch-feed outage degrades JSON-LD coverage only.
   */
  launchProductsPromise: ReturnType<typeof loadOgabasseyLaunchProducts>;
}

/**
 * Crawl-enrichment half of the homepage dynamic content: the semantic-graph
 * JSON-LD and the category/product discovery links. Awaits the category and
 * launch legs (plus the shared product feed for inventory-aware schema
 * prices), so it streams after the product grid — browsers paint products
 * first, while crawlers still receive the fully rendered page.
 */
export async function OgabasseyHomeDiscoverySection({
  merchant,
  pathPrefix,
  productsPromise,
  categoriesPromise,
  launchProductsPromise,
}: OgabasseyHomeDiscoverySectionProps) {
  const baseUrl = buildStoreUrl(merchant);
  const baseTrustProfile = buildMerchantTrustProfile(merchant, baseUrl);
  const [products, categories, launchProducts, trustProfile] =
    await Promise.all([
      productsPromise,
      categoriesPromise,
      launchProductsPromise,
      baseTrustProfile.merchantReviewAuthority
        ? enrichMerchantReviewAuthority(baseTrustProfile)
        : Promise.resolve(baseTrustProfile),
    ]);
  // Yield one macrotask after the discovery legs resolve so that when
  // 'use cache' resolves in memory during PPR resume or SSR, the above-fold
  // <Hero> boundary flushes to the wire before ~29 KB of JSON-LD and
  // discovery Flight chunks are serialized.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const merchantProducts = mapHomeProductsToTemplateProducts(products || []);
  // Inventory (manage_stock/stock) lives only on the template rows; the display
  // -shaped launch items drop it. Map slug -> template row so the schema can
  // still derive availability when a launch copy wins the slug dedupe below —
  // otherwise an out-of-stock managed launch item would be emitted as InStock.
  const merchantInventoryBySlug = new Map(
    merchantProducts
      .filter((product) => Boolean(product.slug))
      .map((product) => [product.slug, product] as const)
  );
  // Schema product list: prepend the visible launch items (deduped) so every
  // carousel slide is represented, then prioritize in-stock products ahead of
  // out-of-stock products so #featured-products positions 1-5 aren't sold-out.
  const dedupedSchemaCandidates = selectLaunchProducts(
    [...launchProducts, ...merchantProducts],
    { limit: launchProducts.length + merchantProducts.length }
  ).map((product) => {
    const inventory = product.slug
      ? merchantInventoryBySlug.get(product.slug)
      : undefined;
    const fallbackManageStock =
      'manage_stock' in product ? product.manage_stock : undefined;
    const fallbackStock = 'stock' in product ? product.stock : undefined;

    return {
      ...product,
      id: String(product.id),
      price:
        typeof product.price === 'number'
          ? product.price
          : 'rawPrice' in product && typeof product.rawPrice === 'number'
            ? product.rawPrice
            : 0,
      manage_stock: inventory?.manage_stock ?? fallbackManageStock,
      stock: inventory?.stock ?? fallbackStock,
    };
  });
  const isHomeCandidatePurchasable = (
    candidate: (typeof dedupedSchemaCandidates)[number]
  ) =>
    resolveCatalogProductAvailability({ ...candidate, status: 'active' })
      .isPurchasable;
  const inStockSchemaProducts = dedupedSchemaCandidates.filter(
    isHomeCandidatePurchasable
  );
  const outOfStockSchemaProducts = dedupedSchemaCandidates.filter(
    (product) => !isHomeCandidatePurchasable(product)
  );
  const schemaProducts = [
    ...inStockSchemaProducts,
    ...outOfStockSchemaProducts,
  ].slice(0, OGABASSEY_HOME_SCHEMA_PRODUCT_LIMIT);
  const merchantCurrency = resolveMerchantCurrencyConfig(merchant);
  const homeDescription = generateMetaDescription(
    merchant.site_description ||
      merchant.site_tagline ||
      `Featured products from ${merchant.business_name}.`
  );
  const homeCollectionSchema =
    merchantProducts.length > 0
      ? generateCollectionPageSchema({
          name: `${merchant.business_name} featured products`,
          description: homeDescription,
          url: baseUrl,
          products: schemaProducts,
          merchantName: merchant.business_name,
          country: merchant.country || 'NG',
          currency: merchantCurrency.code,
          trustProfile,
        })
      : null;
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
  const discoveryCandidateProducts =
    merchantProducts.length > OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT
      ? merchantProducts.slice(OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT)
      : merchantProducts;
  const productDiscoveryLinks = discoveryCandidateProducts
    .map((product) => {
      const canonicalCategorySlug = product.category_slug
        ? canonicalizeCategorySlug(product.category_slug)
        : undefined;
      const path = getProductUrl({
        id: String(product.id),
        name: product.name,
        slug: product.slug,
        category: product.category,
        categories: product.categories,
        category_slug: canonicalCategorySlug,
      });

      return {
        id: String(product.id),
        name: product.name,
        href: path,
      };
    })
    .slice(0, 24);
  const homeSemanticGraphSchema = buildStorefrontHomeSemanticGraph({
    additionalTopics: ['Consumer electronics retail in Nigeria'],
    baseUrl,
    blogEnabled: Boolean(merchant.feature_settings?.blog_enabled),
    categories: categoryDiscoveryLinks,
    collectionSchema: homeCollectionSchema,
    description: homeDescription,
    identityGraph: buildOrganizationGraphSchema(merchant, trustProfile),
    merchantName: merchant.business_name,
    products: merchantProducts,
    topicalFocus: OGABASSEY_ENTITY.topicalFocus,
  });

  return (
    <>
      <JsonLd data={homeSemanticGraphSchema} />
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
    </>
  );
}
