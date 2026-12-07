import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getStorefrontCountryDisplayName } from '@/app/(storefront)/[slug]/seo-helpers';
import {
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import type { RawDbProduct } from '@/lib/normalize-product';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import {
  generateMetaDescription,
  getCanonicalStorefrontFilterSearchParams,
  getIndexableRobotsMetadata,
} from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { resolveStorefrontSeoTitleSeparator } from '@/lib/storefront-brand-settings';
import { buildStorefrontMetadataTitle } from '@/lib/storefront-metadata-title';
import {
  buildStorefrontPageHref,
  parseStorefrontPageParam,
  STOREFRONT_PRODUCTS_PER_PAGE,
} from '@/lib/storefront-pagination';
import { buildCategorySeoDecision } from '@/lib/storefront-seo/build-category-seo-decision';
import { buildFactualStorefrontDescription } from '@/lib/storefront-seo/build-factual-storefront-description';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { getStorefrontOpenGraphImages } from '@/lib/storefront-social-images';
import { buildStorefrontTwitterMetadata } from '@/lib/storefront-twitter-metadata';
import { isDomainIdentifier } from '@/lib/validation';
import {
  buildCategoryPageHubModel,
  getCategoryPageProductSlots,
  isCategoryPageProductSlot,
  normalizeCategoryPageProducts,
  resolveCategoryPageName,
} from './category-page-content-helpers';
import { usesSearchParamsFreeCategoryMetadata } from './category-static-query-noindex';
import { loadFilteredCategoryPageData } from './load-filtered-category-page-data';

export interface CategoryPageMetadataProps {
  params: Promise<{
    slug: string;
    category: string;
  }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function resolveCategoryPageMetadata({
  params,
  searchParams,
}: CategoryPageMetadataProps): Promise<Metadata> {
  const { slug, category } = await params;
  // Over-long / repeatedly-encoded bot segments can never match; bail before
  // getCachedMerchant (keys on slug) or getCachedCategoryPageData ->
  // getCachedCategoryPageShellData (local `'use cache'`, keys on category and
  // queries eq('slug', category)) runs with an unbounded key.
  if (
    !evaluateStorefrontSlugSafety(slug).safe ||
    !evaluateStorefrontSlugSafety(category).safe
  ) {
    notFound();
  }

  // Cache Components invariant: keep generateMetadata request-searchParams-free
  // for static OgaBassey tenants so Next.js prerenders <title>, <meta
  // name="description">, and canonical into <head> of the static PPR shell
  // instead of streaming metadata into <body>. Non-static tenants render
  // dynamically and keep query-specific pagination/filter/noindex metadata.
  // Filtered or invalid-page query URLs on static OgaBassey tenants emit a
  // hoisted <meta name="robots" content="noindex, follow" /> inside Suspense in
  // CategoryPageContent.
  const resolvedSearchParams = usesSearchParamsFreeCategoryMetadata(slug)
    ? {}
    : await searchParams;
  const currentPage = parseStorefrontPageParam(resolvedSearchParams.page);

  // Only reachable for dynamic (non-static-OgaBassey) tenants because static
  // OgaBassey skips `searchParams` above so `currentPage` is always 1 here;
  // invalid `?page=` on static OgaBassey PPR routes is handled inside Suspense
  // in `CategoryPageContent` with a hoisted `noindex, follow` meta tag.
  if (!currentPage) {
    notFound();
  }

  const merchant = isDomainIdentifier(slug)
    ? await getCachedMerchantByDomain(slug)
    : await getCachedMerchant(slug);

  if (!merchant) {
    notFound();
  }

  const productOffset = (currentPage - 1) * STOREFRONT_PRODUCTS_PER_PAGE;
  const metadataHubSlug = resolvedSearchParams.graphicsHub;
  const { data } = await loadFilteredCategoryPageData({
    category,
    merchantId: merchant.id,
    productLimit: STOREFRONT_PRODUCTS_PER_PAGE,
    productOffset,
    rawGraphics: resolvedSearchParams.graphics,
    storeSlug: slug,
    trustedHubSlug:
      typeof metadataHubSlug === 'string' ? metadataHubSlug : undefined,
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

  const categoryName = resolveCategoryPageName(data, category);
  const productSlots = getCategoryPageProductSlots(data);
  const normalizedProducts = normalizeCategoryPageProducts(
    data.products as unknown as RawDbProduct[],
    undefined,
    merchant.country
  );
  const computedTotalPages = Math.max(
    1,
    Math.ceil(
      (data.productCount ?? productSlots.length) / STOREFRONT_PRODUCTS_PER_PAGE
    )
  );
  const totalPages = data.productIdsQueryFailed
    ? Math.max(computedTotalPages, currentPage)
    : computedTotalPages;

  // Dynamic tenants resolve `searchParams` before headers flush and return a
  // true HTTP 404 for out-of-range pagination (while still failing open when
  // `productIdsQueryFailed` makes the true page count unknown). Static
  // OgaBassey PPR routes stay at `currentPage === 1` here and handle overflow
  // inside Suspense in `CategoryPageContent`.
  if (!data.productIdsQueryFailed && currentPage > totalPages) {
    notFound();
  }

  const productSlotOffset = data.productsArePrePaginated ? 0 : productOffset;
  const paginatedProducts = normalizeCategoryPageProducts(
    productSlots
      .slice(
        productSlotOffset,
        productSlotOffset + STOREFRONT_PRODUCTS_PER_PAGE
      )
      .filter(isCategoryPageProductSlot),
    undefined,
    merchant.country
  );

  const baseUrl = buildStoreUrl(merchant);
  const canonicalFilterParams =
    getCanonicalStorefrontFilterSearchParams(resolvedSearchParams);
  const canonicalFilterQuery = canonicalFilterParams.toString();
  const categoryUrl = `${baseUrl}/${category}${canonicalFilterQuery ? `?${canonicalFilterQuery}` : ''}`;
  const hubContent = buildCategoryPageHubModel({
    data,
    categorySlug: category,
    categoryName,
    merchantBusinessName: merchant.business_name,
    merchantCurrency: resolveMerchantCurrencyConfig(merchant).code,
    storeUrl: baseUrl,
    products: normalizedProducts,
  });
  const paginatedCategoryUrl = buildStorefrontPageHref(
    categoryUrl,
    currentPage
  );

  const titleFragment = hubContent.intro.heading;
  const pageTitleFragment =
    currentPage > 1 ? `Page ${currentPage} | ${titleFragment}` : titleFragment;
  const { metadataTitle, title } = buildStorefrontMetadataTitle({
    title: pageTitleFragment,
    separator: resolveStorefrontSeoTitleSeparator(merchant),
    suffix: merchant.business_name,
    fallback: categoryName,
  });
  const countryDisplayName = getStorefrontCountryDisplayName(merchant.country);
  const locationPhrase = countryDisplayName ? ` in ${countryDisplayName}` : '';
  const factualFallback = buildFactualStorefrontDescription({
    businessName: merchant.business_name,
    siteDescription: null,
    siteTagline: null,
    categoryName,
    country: merchant.country,
  });
  const fallbackDescription =
    merchant.business_name?.trim() && categoryName.trim()
      ? `Shop ${categoryName.toLowerCase()} at ${merchant.business_name}${locationPhrase}. Compare available models, specifications, and current prices before you buy.`
      : factualFallback;
  const baseDescription =
    hubContent.intro.description.trim() || fallbackDescription;
  const pageAwareDescription =
    currentPage > 1
      ? `Page ${currentPage} of ${totalPages}: ${baseDescription}`
      : baseDescription;
  const pageAwareFallback =
    currentPage > 1
      ? `Page ${currentPage} of ${totalPages}: ${fallbackDescription}`
      : fallbackDescription;
  const description = generateMetaDescription(pageAwareDescription, 160, {
    minLength: 110,
    fallback: pageAwareFallback,
  });
  const firstProductImage = paginatedProducts[0]?.image || null;
  const socialImageCandidates = [firstProductImage, merchant.logo_url];
  const socialMedia = merchant.social_media as Record<
    string,
    string | null | undefined
  > | null;
  const categoryQueryFailed =
    'categoryQueryFailed' in data && data.categoryQueryFailed === true;
  const existingRobots = getIndexableRobotsMetadata(resolvedSearchParams);
  const baseRobots =
    existingRobots && typeof existingRobots === 'object' ? existingRobots : {};
  const baseGoogleBot =
    typeof baseRobots.googleBot === 'object' ? baseRobots.googleBot : {};
  const categoryDecision = buildCategorySeoDecision({
    isStorePublished: merchant.is_published === true,
    isAvailable:
      !categoryQueryFailed &&
      (data.isCollection || data.isInactiveCategory === false),
    querySucceeded: !data.productsQueryFailed && !categoryQueryFailed,
    activeProductCount: data.productCount ?? productSlots.length,
  });
  const finalIndex =
    baseRobots.index === true &&
    !data.productsQueryFailed &&
    categoryDecision.index;

  return {
    title: metadataTitle,
    description,
    alternates: {
      canonical: paginatedCategoryUrl,
    },
    robots: {
      ...baseRobots,
      index: finalIndex,
      follow: true,
      googleBot: { ...baseGoogleBot, index: finalIndex, follow: true },
    },
    openGraph: {
      title,
      description,
      url: paginatedCategoryUrl,
      type: 'website',
      siteName: merchant.business_name,
      images: getStorefrontOpenGraphImages(
        baseUrl,
        categoryName,
        ...socialImageCandidates
      ),
    },
    twitter: buildStorefrontTwitterMetadata({
      baseUrl,
      businessName: merchant.business_name,
      description,
      images: socialImageCandidates,
      socialMedia,
      title,
    }),
  };
}
