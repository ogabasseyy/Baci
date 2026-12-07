import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { JsonLd } from '@/components/seo/json-ld';
import { CategoryPage as OgabasseyCategoryPage } from '@/components/storefront/ogabassey/pages/category-page';
import { V2ComparisonScope } from '@/components/storefront/ogabassey/providers/v2-comparison-scope';
import { CategoryHubSections } from '@/components/storefront/ogabassey/seo/category-hub-sections';
import { getMerchantByIdentifier } from '@/lib/cached-data';
import type { RawDbProduct } from '@/lib/normalize-product';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { buildStoreUrl } from '@/lib/store-url';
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
import {
  buildCategoryPageHubModel,
  getCategoryPageProductSlots,
  hasMaintainedCategoryCompareHubLink,
  isCategoryPageProductSlot,
  normalizeCategoryPageProducts,
  resolveCategoryPageName,
  toClientCategoryPageProducts,
  toCollectionSchemaProduct,
} from './category-page-content-helpers';
import { buildCategoryPageContentSchemas } from './category-page-content-schema';
import { CategoryPageCrawlSummary } from './category-page-crawl-summary';
import { CategoryPageDeferredCompareLinks } from './category-page-deferred-compare-links';
import { loadGraphicsHubLinks } from './category-page-graphics-hub-links';
import { CategoryPageMerchantShell } from './category-page-merchant-shell';
import {
  renderMissingCategoryPageContent,
  renderStaticCategoryQueryHeadTags,
  shouldUseStaticCategoryPaginationSoftNotFound,
  usesSearchParamsFreeCategoryMetadata,
} from './category-static-query-noindex';
import { loadCategoryHubContent } from './load-category-hub-content';
import { loadFilteredCategoryPageData } from './load-filtered-category-page-data';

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

  // Tied directly to `usesSearchParamsFreeCategoryMetadata(slug)`: only
  // searchParams-free static PPR listing routes keep the hoisted-`noindex`
  // soft-not-found UI after headers flush; dynamic routes and curated hubs
  // return a true HTTP 404 via `notFound()`.
  const useStaticPprPaginationSoftNotFound =
    shouldUseStaticCategoryPaginationSoftNotFound(slug, {
      enabled: emitStaticQuerySeoTags,
      hasSearchParamsFreeMetadata: usesSearchParamsFreeCategoryMetadata(slug),
      trustedGraphics,
    });

  if (!currentPage) {
    if (useStaticPprPaginationSoftNotFound) {
      return renderMissingCategoryPageContent(slug, true);
    }
    notFound();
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

  if (!data.isCollection && data.isInactiveCategory) {
    notFound();
  }

  if (
    !data.isCollection &&
    !data.category?.id &&
    data.products.length === 0 &&
    !data.productsQueryFailed &&
    !data.categoryQueryFailed
  ) {
    notFound();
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
  const products = data.products as unknown as RawDbProduct[];
  const computedTotalPages = Math.max(
    1,
    Math.ceil(
      (data.productCount ?? productSlots.length) / STOREFRONT_PRODUCTS_PER_PAGE
    )
  );
  const totalPages = data.productIdsQueryFailed
    ? Math.max(computedTotalPages, currentPage)
    : computedTotalPages;
  const pageStartIndex = data.productsArePrePaginated ? 0 : productOffset;

  if (!data.productIdsQueryFailed && currentPage > totalPages) {
    if (useStaticPprPaginationSoftNotFound) {
      return renderMissingCategoryPageContent(slug, true);
    }
    notFound();
  }

  const categoryName = resolveCategoryPageName(data, category);
  const normalizedProducts = normalizeCategoryPageProducts(
    products,
    category,
    merchant.country
  );
  const hubNormalizedProducts = hubProducts
    ? normalizeCategoryPageProducts(hubProducts, category, merchant.country)
    : data.productsQueryFailed
      ? []
      : normalizedProducts;
  const paginatedNormalizedProducts = normalizeCategoryPageProducts(
    productSlots
      .slice(pageStartIndex, pageStartIndex + STOREFRONT_PRODUCTS_PER_PAGE)
      .filter(isCategoryPageProductSlot),
    category,
    merchant.country
  );
  const categoryPageProducts = data.productsQueryFailed
    ? paginatedNormalizedProducts
    : normalizedProducts;
  const productsArePrePaginated =
    data.productsArePrePaginated ||
    (data.productsQueryFailed && !data.productIdsQueryFailed);
  const collectionSchemaProducts = paginatedNormalizedProducts.map(
    toCollectionSchemaProduct
  );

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
    });
  const comparisonLinks = hubContent.comparisonLinks ?? [];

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
            hubSections={<CategoryHubSections hub={hubContent} />}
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
