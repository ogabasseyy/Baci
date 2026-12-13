import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { buildStoreUrl } from '@/lib/store-url';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { isValidMerchantIdentifier } from '@/lib/validation';
import { buildCategoryProductMetadata } from './category-product-metadata';
import { getProductRouteControl } from './category-product-route-control';
import { shouldRedirectVariantSelectionParams } from './critical-variant-selection';
import { PRERENDER_PLACEHOLDER_PRODUCT_SLUG } from './product-static-params';

export interface CategoryProductMetadataProps {
  params: Promise<{
    slug: string;
    category: string;
    productSlug: string;
  }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
}

const CANONICAL_PRODUCT_REDIRECT_METADATA: Metadata = {
  // Replace root metadata alternates so noindex fallback pages do not inherit a canonical.
  alternates: null,
  robots: { index: false, follow: true },
};

const PRODUCT_NOT_FOUND_METADATA: Metadata = {
  title: 'Product not found',
  description: 'This product is unavailable or has moved.',
  // Replace root metadata alternates so soft-404 pages do not inherit a canonical.
  alternates: null,
  robots: { index: false, follow: true },
  openGraph: {
    title: 'Product not found',
    description: 'This product is unavailable or has moved.',
  },
  twitter: {
    card: 'summary',
    title: 'Product not found',
    description: 'This product is unavailable or has moved.',
  },
};

export async function resolveCategoryProductPageMetadata({
  params,
  searchParams,
}: CategoryProductMetadataProps): Promise<Metadata> {
  const { slug, category, productSlug } = await params;
  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  if (productSlug === PRERENDER_PLACEHOLDER_PRODUCT_SLUG) {
    return PRODUCT_NOT_FOUND_METADATA;
  }

  // Gate only productSlug (the crash vector — it reaches `'use cache'`/Supabase
  // lookups): skip getProductRouteControl for an unsafe product slug, then fall
  // through to the shared missing-route handling below (which still runs the
  // bounded merchant existence check, so a nonexistent tenant hard-404s). The
  // category segment is NOT gated: it only feeds an in-memory string comparison
  // (hasCategoryMismatch), never a cache/DB key, so a valid product under an
  // over-long category must still reach getProductRouteControl to emit the
  // canonical-category 308 redirect instead of a soft not-found.
  const routeControl = evaluateStorefrontSlugSafety(productSlug).safe
    ? await getProductRouteControl(slug, category, productSlug)
    : null;

  if (!routeControl) {
    const merchant = await getRequestScopedMerchant(slug);

    if (!merchant) {
      notFound();
    }

    if (isStorefrontUnpublished(merchant)) {
      return PRODUCT_NOT_FOUND_METADATA;
    }

    notFound();
  }

  // Don't redirect from generateMetadata — Next.js can't change HTTP status
  // from here and falls back to an HTML <meta refresh>, which Google indexes
  // as "Excluded by 'noindex' tag". The page component below runs the same
  // permanentRedirect() before any HTML streams, producing a real HTTP 308.
  // Return bare, noindex metadata here as a safety net for the race.
  const { result } = routeControl;

  if (!('product' in result)) {
    return CANONICAL_PRODUCT_REDIRECT_METADATA;
  }

  const { product, merchant, categoryMismatch, needsValuesRedirect } = result;

  if (categoryMismatch || needsValuesRedirect) {
    return CANONICAL_PRODUCT_REDIRECT_METADATA;
  }

  // Cache Components invariant: keep generateMetadata request-searchParams-free
  // for static OgaBassey tenants so Next.js prerenders <title>, <meta
  // name="description">, and canonical into <head> of the static PPR shell
  // instead of streaming metadata into <body>. Non-static tenants render
  // dynamically and keep query-specific variant/offer noindex metadata.
  const resolvedSearchParams =
    !isOgabasseyStaticTenant(slug) && searchParams
      ? await searchParams
      : undefined;

  if (
    resolvedSearchParams &&
    shouldRedirectVariantSelectionParams(product, resolvedSearchParams)
  ) {
    return CANONICAL_PRODUCT_REDIRECT_METADATA;
  }

  const baseUrl = buildStoreUrl(merchant);
  return buildCategoryProductMetadata({
    baseUrl,
    merchant,
    product,
    searchParams: resolvedSearchParams,
    storeSlug: slug,
  });
}
