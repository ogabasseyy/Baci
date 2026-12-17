import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { JsonLd } from '@/components/seo/json-ld';
import { CategoryPage as OgabasseyCategoryPage } from '@/components/storefront/ogabassey/pages/category-page';
import categoryPageStyles from '@/components/storefront/ogabassey/pages/category-page.module.css';
import { V2ComparisonScope } from '@/components/storefront/ogabassey/providers/v2-comparison-scope';
import { CategoryHubSections } from '@/components/storefront/ogabassey/seo/category-hub-sections';
import { getMerchantByIdentifier } from '@/lib/cached-data';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { buildStoreUrl } from '@/lib/store-url';
import { getStorefrontAgentAvailability } from '@/lib/storefront-agent-availability';
import {
  buildHubPaginationBasePath,
  resolveCarriedHubSlug,
} from '@/lib/storefront-category/gaming-laptop-graphics-hubs';
import {
  parseStorefrontPageParam,
  STOREFRONT_PRODUCTS_PER_PAGE,
} from '@/lib/storefront-pagination';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import {
  buildCategoryPageHubModel,
  getCategoryPageProductSlots,
  hasMaintainedCategoryCompareHubLink,
  resolveCategoryPageName,
  toClientCategoryPageProducts,
} from './category-page-content-helpers';
import { buildCategoryPageContentSchemas } from './category-page-content-schema';
import { CategoryPageCrawlSummary } from './category-page-crawl-summary';
import { CategoryPageDeferredCompareLinks } from './category-page-deferred-compare-links';
import { loadGraphicsHubLinks } from './category-page-graphics-hub-links';
import { CategoryPageMerchantShell } from './category-page-merchant-shell';
import {
  isCategoryUnavailable,
  resolveCategoryPaginationMetrics,
  resolveMissingCategoryPageOutcome,
  shouldRenderStaticPprMissingCategory,
} from './category-page-missing-state';
import { resolveCategoryPageProductGroups } from './category-page-product-groups';
import { renderStaticCategoryQueryHeadTags } from './category-static-query-noindex';
import { ListingPriceGuide } from './listing-price-guide';
import { loadCategoryHubContent } from './load-category-hub-content';
import { loadFilteredCategoryPageData } from './load-filtered-category-page-data';
import { shouldUseCommittedCategoryHero } from './should-use-committed-category-hero';

interface PageProps {
  params: Promise<{ slug: string; category: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  titleHeading?: 'h1' | 'h2';
  canonicalBaseUrl?: string;
  seoPageName?: string;
  trustedGraphics?: boolean;
  hubSlug?: string;
  /** Only true on the dynamic `[category]/page.tsx` route; false on curated hubs. */
  emitStaticQuerySeoTags?: boolean;
}

export async function CategoryPageContent({
  canonicalBaseUrl,
  emitStaticQuerySeoTags = false,
  params,
  searchParams,
  seoPageName,
  titleHeading = 'h1',
  trustedGraphics = false,
  hubSlug,
}: PageProps) {
  const { slug, category } = await params;
  const resolvedSearchParams = await searchParams;
  const { graphics, graphicsHub, page } = resolvedSearchParams;
  const merchant = await getMerchantByIdentifier(slug);

  if (!merchant) {
    notFound();
  }

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  if (!evaluateStorefrontSlugSafety(category).safe) {
    notFound();
  }

  const currentPage = parseStorefrontPageParam(page);
  const useStaticPprSoftNotFound = shouldRenderStaticPprMissingCategory({
    emitStaticQuerySeoTags,
    slug,
    trustedGraphics,
  });

  if (!currentPage) {
    return resolveMissingCategoryPageOutcome({
      slug,
      useStaticPprSoftNotFound,
    });
  }

  const productOffset = (currentPage - 1) * STOREFRONT_PRODUCTS_PER_PAGE;
  const { data, graphicsOptions, selectedGraphics } =
    await loadFilteredCategoryPageData({
      category,
      merchantId: merchant.id,
      productLimit: STOREFRONT_PRODUCTS_PER_PAGE,
      productOffset,
      rawGraphics: graphics,
      storeSlug: slug,
      trustedGraphics,
      trustedHubSlug: typeof graphicsHub === 'string' ? graphicsHub : undefined,
    });

  if (isCategoryUnavailable(data)) {
    return resolveMissingCategoryPageOutcome({
      slug,
      useStaticPprSoftNotFound,
    });
  }

  const { guidePosts, brandAuthorityEntries, hubProducts, compareProducts } =
    await loadCategoryHubContent({
      merchantId: merchant.id,
      categorySlug: category,
      categoryData: data,
      storeSlug: slug,
      isFiltered: selectedGraphics.length > 0,
    });

  const productSlots = getCategoryPageProductSlots(data);
  const { pageStartIndex, isOutOfRange } = resolveCategoryPaginationMetrics({
    currentPage,
    perPage: STOREFRONT_PRODUCTS_PER_PAGE,
    productCount: data.productCount,
    productIdsQueryFailed: data.productIdsQueryFailed,
    productOffset,
    productsArePrePaginated: data.productsArePrePaginated,
    productSlotCount: productSlots.length,
  });

  if (isOutOfRange) {
    return resolveMissingCategoryPageOutcome({
      slug,
      useStaticPprSoftNotFound,
    });
  }

  const categoryName = resolveCategoryPageName(data, category);
  const {
    categoryPageProducts,
    collectionSchemaProducts,
    hubNormalizedProducts,
    productsArePrePaginated,
  } = resolveCategoryPageProductGroups({
    category,
    country: merchant.country,
    data,
    hubProducts,
    pageStartIndex,
    perPage: STOREFRONT_PRODUCTS_PER_PAGE,
    productSlots,
  });

  const baseUrl = buildStoreUrl(merchant);
  const requestScopedBaseUrl = baseUrl;
  const graphicsHubLinks = await loadGraphicsHubLinks({
    category,
    graphicsOptions,
    requestScopedBaseUrl,
    slug,
    store: merchant,
  });
  const currencyCode = resolveMerchantCurrencyConfig(merchant).code;
  const hubContent = buildCategoryPageHubModel({
    data,
    categorySlug: category,
    categoryName,
    merchantBusinessName: merchant.business_name,
    merchantCurrency: currencyCode,
    storeUrl: requestScopedBaseUrl,
    products: hubNormalizedProducts,
    compareProducts,
    ...(graphicsHubLinks.length > 0
      ? { comparisonLinks: graphicsHubLinks }
      : {}),
    guidePosts,
    brandAuthorityEntries,
  });
  const canonicalCategoryUrl = canonicalBaseUrl ?? `${baseUrl}/${category}`;
  const paginatedCategoryUrl =
    currentPage > 1
      ? `${canonicalCategoryUrl}?page=${currentPage}`
      : canonicalCategoryUrl;

  const parent = data.category?.parent as unknown as {
    name: string;
    slug: string;
  } | null;
  const { breadcrumbSchema, collectionSchema, faqSchema } =
    buildCategoryPageContentSchemas({
      baseUrl,
      canonicalCategoryUrl,
      categoryName,
      country: merchant.country,
      currencyCode,
      hubContent,
      isCollection: data.isCollection,
      merchantBusinessName: merchant.business_name,
      paginatedCategoryUrl,
      parent,
      products: collectionSchemaProducts,
      seoPageName,
      trustProfile: buildMerchantTrustProfile(merchant, baseUrl),
    });
  const comparisonLinks = hubContent.comparisonLinks ?? [];
  const hideCommittedHero = shouldUseCommittedCategoryHero({
    slug,
    pageParam: page,
    graphicsParam: graphics,
    isCollection: data.isCollection,
    emitStaticQuerySeoTags,
    trustedGraphics,
    titleHeading,
  });

  return (
    <>
      {renderStaticCategoryQueryHeadTags({
        currentPage,
        enabled: emitStaticQuerySeoTags,
        paginatedCategoryUrl,
        searchParams: resolvedSearchParams,
        slug,
        trustedGraphics,
      })}
      <JsonLd data={collectionSchema} />
      <JsonLd data={breadcrumbSchema} />
      {faqSchema && <JsonLd data={faqSchema} />}

      <CategoryPageMerchantShell merchant={merchant} storeSlug={slug}>
        <V2ComparisonScope storageNamespace={merchant.id}>
          <OgabasseyCategoryPage
            prioritizeFirstRowImages={merchant.slug === 'ogabassey'}
            hasExternalHubSections
            hideCommittedHero={hideCommittedHero}
            hubSlug={resolveCarriedHubSlug({
              graphicsOptions,
              hubSlug,
              rawGraphics: graphics,
              trustedHubSlug:
                typeof graphicsHub === 'string' ? graphicsHub : undefined,
            })}
            // Curated hub pages keep their own pagination route
            // (/gaming-laptops/graphics/[slug]?page=N) instead of the generic
            // listing pagination path (?graphics=...), which is noindex.
            paginationBasePath={buildHubPaginationBasePath({
              baseUrl,
              canonicalBaseUrl,
              requestScopedBaseUrl,
            })}
            currentPage={currentPage}
            productsArePrePaginated={productsArePrePaginated}
            categoryImage={
              !data.isCollection ? data.category?.image_url : undefined
            }
            itemsPerPage={STOREFRONT_PRODUCTS_PER_PAGE}
            products={toClientCategoryPageProducts(categoryPageProducts)}
            graphicsOptions={graphicsOptions}
            selectedGraphics={selectedGraphics}
            titleHeading={titleHeading}
            totalProductCount={
              productsArePrePaginated
                ? (data.productCount ?? productSlots.length)
                : undefined
            }
          />
        </V2ComparisonScope>
        <div className={`${categoryPageStyles.page} flow-root pb-20`}>
          {merchant.slug === 'ogabassey' &&
            currencyCode === 'NGN' &&
            currentPage === 1 &&
            !graphics &&
            !graphicsHub &&
            !hubSlug &&
            !trustedGraphics &&
            !data.productsQueryFailed && (
              <ListingPriceGuide
                label={categoryName}
                products={categoryPageProducts
                  .slice(0, STOREFRONT_PRODUCTS_PER_PAGE)
                  .map((product) => ({
                    ...product,
                    id: String(product.id),
                    slug: product.slug ?? '',
                    condition: product.condition ?? '',
                    price: product.rawPrice,
                    availability:
                      getStorefrontAgentAvailability({
                        manage_stock: product.manage_stock,
                        stock: product.stock,
                      }).availability === 'in_stock'
                        ? ('InStock' as const)
                        : ('OutOfStock' as const),
                  }))}
                prefix={baseUrl}
              />
            )}
          <CategoryHubSections hub={hubContent} />
        </div>
      </CategoryPageMerchantShell>
      <CategoryPageCrawlSummary
        categoryName={categoryName}
        merchantName={merchant.business_name}
        productNames={categoryPageProducts.map((product) => product.name)}
      />
      {!data.isCollection &&
      !hasMaintainedCategoryCompareHubLink(comparisonLinks, category) ? (
        <Suspense fallback={null}>
          <CategoryPageDeferredCompareLinks
            storeUrl={requestScopedBaseUrl}
            merchantId={merchant.id}
            categorySlug={category}
            categoryName={categoryName}
          />
        </Suspense>
      ) : null}
    </>
  );
}
