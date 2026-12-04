import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import type { BreadcrumbList, CollectionPage } from 'schema-dts';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { JsonLd, type JsonLdData } from '@/components/seo/json-ld';
import { ExperienceServerBoundary } from '@/components/storefront/experience/experience-server-boundary';
import { StorefrontPagination } from '@/components/storefront/ogabassey/components/StorefrontPagination';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import {
  getRequestScopedMerchant,
  getStorefrontCategories,
} from '@/lib/cached-data';
import { getCachedStorefrontProductIndex } from '@/lib/cached-storefront-product-index';
import { formatDisplayCurrency } from '@/lib/format-display-currency';
import { getKnownOgaBasseyMerchantId } from '@/lib/ogabassey-route-identity';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { asRoute } from '@/lib/routes';
import {
  generateBreadcrumbSchema,
  generateCollectionPageSchema,
  getCanonicalStorefrontFilterSearchParams,
  getIndexableRobotsMetadata,
} from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import {
  buildStorefrontPageHref,
  parseStorefrontPageParam,
  STOREFRONT_PRODUCTS_PER_PAGE,
} from '@/lib/storefront-pagination';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import { normalizeProductIndexCategories } from './normalize-product-index-categories';
import { ProductsCatalogGrid } from './products-catalog-grid';
import { ProductsPageDeferredLinkModules } from './products-page-deferred-link-modules';
import '../ogabassey-index.css';

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  renderHeading?: boolean;
}

function loadProductsListing(merchantId: string, page: number) {
  return Promise.all([
    getStorefrontCategories(merchantId),
    getCachedStorefrontProductIndex(merchantId, {
      page,
      limit: STOREFRONT_PRODUCTS_PER_PAGE,
    }),
  ]);
}

export async function ProductsPageContent({
  params,
  searchParams,
  renderHeading = true,
}: PageProps) {
  const { slug } = await params;
  const resolvedSearchParams = await searchParams;
  const currentPage = parseStorefrontPageParam(resolvedSearchParams.page);

  if (!currentPage) {
    notFound();
  }

  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  const merchantPromise = getRequestScopedMerchant(slug);
  const knownMerchantId = getKnownOgaBasseyMerchantId(slug);
  const listingPromise = knownMerchantId
    ? loadProductsListing(knownMerchantId, currentPage)
    : null;
  // The early public read may finish before publication and identity checks.
  // Only use that result when the request resolves to the same merchant.
  void listingPromise?.catch(() => undefined);
  const merchant = await merchantPromise;

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  const showMaintainedLinkModules = merchant.id === OGABASSEY_MERCHANT_ID;

  const [categoryResult, currentProductIndex] = await (merchant.id ===
    knownMerchantId && listingPromise
    ? listingPromise
    : loadProductsListing(merchant.id, currentPage));
  const { categories } = categoryResult;
  const totalPages = Math.max(1, currentProductIndex.totalPages || 1);

  if (!currentProductIndex.hasError && currentPage > totalPages) {
    notFound();
  }

  const baseUrl = buildStoreUrl(merchant);
  const pathPrefix = isDomainIdentifier(slug) ? '' : `/${merchant.slug}`;
  const description =
    merchant.site_description ||
    `Browse all products available at ${merchant.business_name}.`;
  const displayCategories = normalizeProductIndexCategories(categories);
  const productsPageUrl =
    currentPage > 1
      ? `${baseUrl}/products?page=${currentPage}`
      : `${baseUrl}/products`;
  const queryRobots = getIndexableRobotsMetadata(resolvedSearchParams);
  const noindex =
    typeof queryRobots === 'object' && queryRobots?.index === false;
  const filterQuery =
    getCanonicalStorefrontFilterSearchParams(resolvedSearchParams).toString();
  const queryCanonical = buildStorefrontPageHref(
    `${baseUrl}/products${filterQuery ? `?${filterQuery}` : ''}`,
    currentPage
  );
  const breadcrumbSchema: JsonLdData<BreadcrumbList> = generateBreadcrumbSchema(
    [
      { name: merchant.business_name, url: baseUrl },
      { name: 'Products', url: productsPageUrl },
    ]
  );
  const payoutCurrency = resolveMerchantCurrencyConfig(merchant).code;
  const collectionSchema: JsonLdData<CollectionPage> =
    generateCollectionPageSchema({
      name: 'Products',
      description,
      url: productsPageUrl,
      products: currentProductIndex.products,
      merchantName: merchant.business_name,
      currency: payoutCurrency,
    });
  const formatProductPrice = (amount: number) =>
    formatDisplayCurrency(amount, payoutCurrency, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });
  const rangeStart =
    currentProductIndex.totalCount === 0
      ? 0
      : (currentPage - 1) * STOREFRONT_PRODUCTS_PER_PAGE + 1;
  const rangeEnd =
    currentProductIndex.totalCount === 0
      ? 0
      : rangeStart + currentProductIndex.products.length - 1;

  const pageContent = (
    <ExperienceServerBoundary
      merchant={merchant}
      path="/products"
      fallback={
        <>
          <JsonLd data={collectionSchema} />
          <JsonLd data={breadcrumbSchema} />

          <div
            data-ogabassey-index={
              merchant.slug === 'ogabassey' ? 'products' : undefined
            }
            className="min-h-screen bg-[color-mix(in_srgb,var(--store-background,#ffffff)_94%,var(--store-background-text,#111827)_6%)] pb-20 pt-6"
          >
            <div className="oga-index-wrap mx-auto max-w-[1400px] px-4 md:px-6">
              <nav
                aria-label="Breadcrumb"
                className="flex items-center gap-2 text-sm text-store-background-text/75"
              >
                <ol className="flex flex-wrap items-center gap-2">
                  <li>
                    <Link
                      href={asRoute(pathPrefix || '/')}
                      prefetch={false}
                      className="transition-colors hover:text-store-primary"
                    >
                      Home
                    </Link>
                  </li>
                  <li className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="text-store-background-text/40"
                    >
                      /
                    </span>
                    <span
                      aria-current="page"
                      className="font-medium text-store-background-text"
                    >
                      Products
                    </span>
                  </li>
                </ol>
              </nav>

              <div className="oga-index-heading mt-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div className="space-y-2">
                  {renderHeading && (
                    <h1 className="text-3xl font-bold text-store-background-text md:text-4xl">
                      Products
                    </h1>
                  )}
                  <p className="max-w-2xl text-sm text-store-background-text/60 md:text-base">
                    {description}
                  </p>
                </div>

                <p
                  aria-live="polite"
                  className="text-sm text-store-background-text/50"
                >
                  Showing {rangeStart}-{rangeEnd} of{' '}
                  {currentProductIndex.totalCount} products
                </p>
              </div>

              {displayCategories.length > 0 && (
                <section className="oga-index-categories mt-8 rounded-3xl border border-store-background-text/10 bg-store-background p-5 shadow-sm">
                  <h2 className="text-lg font-semibold text-store-background-text">
                    Browse Categories
                  </h2>
                  <div className="mt-4 flex flex-wrap gap-3">
                    {displayCategories.map((category) => (
                      <Link
                        key={category.id}
                        href={asRoute(`${pathPrefix}/${category.slug}`)}
                        prefetch={false}
                        className="rounded-full border border-store-background-text/10 bg-store-background px-4 py-2 text-sm font-medium text-store-background-text transition-colors hover:border-store-primary hover:text-store-primary"
                      >
                        {category.name}
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {currentProductIndex.products.length === 0 ? (
                <div className="oga-index-empty mt-10 rounded-3xl border border-store-background-text/10 bg-store-background px-6 py-16 text-center shadow-sm">
                  <h2 className="text-xl font-semibold text-store-background-text">
                    No products available
                  </h2>
                  <p className="mt-2 text-sm text-store-background-text/75">
                    This storefront does not have any published products yet.
                  </p>
                </div>
              ) : (
                <>
                  <ProductsCatalogGrid
                    formatPrice={formatProductPrice}
                    pathPrefix={pathPrefix}
                    prioritizeFirstImage={showMaintainedLinkModules}
                    products={currentProductIndex.products}
                    rangeStart={rangeStart}
                    totalCount={currentProductIndex.totalCount}
                  />

                  <StorefrontPagination
                    ariaLabel="Products pagination"
                    basePath={`${pathPrefix}/products`}
                    crawlDiscoveryAllPagesThreshold={20}
                    crawlDiscoveryLabel="Browse product index pages"
                    crawlDiscoveryMaxLinks={24}
                    crawlDiscoveryPageLabel="Products page"
                    currentPage={currentPage}
                    totalPages={totalPages}
                  />
                </>
              )}
              {/* These links are independently streamed SEO enrichment. Keep them
              after the catalog so their late arrival cannot push painted cards. */}
              {showMaintainedLinkModules && currentPage === 1 && (
                <Suspense fallback={null}>
                  <ProductsPageDeferredLinkModules
                    baseUrl={baseUrl}
                    categories={displayCategories}
                    merchantId={merchant.id}
                    pathPrefix={pathPrefix}
                    productTotalPages={totalPages}
                  />
                </Suspense>
              )}
            </div>
          </div>
        </>
      }
    />
  );

  return (
    <>
      {isOgabasseyStaticTenant(slug) && (
        <>
          <link rel="canonical" href={queryCanonical} />
          {noindex && <meta name="robots" content="noindex, follow" />}
        </>
      )}
      {pageContent}
    </>
  );
}
