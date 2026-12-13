import '@/app/(storefront)/storefront-pdp-critical.css';
import '@/app/(storefront)/storefront-pdp-critical-summary.css';
import '@/app/(storefront)/storefront-pdp-critical-summary-dark.css';
import '@/app/(storefront)/storefront-pdp-description-critical.css';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { StorefrontRouteNotFoundContent } from '@/app/(storefront)/[slug]/storefront-route-not-found-content';
import { ExperienceServerBoundary } from '@/components/storefront/experience/experience-server-boundary';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { experienceOwnsProductRoute } from '@/lib/experience/product-route-ownership';
import { loadPublishedExperience } from '@/lib/experience/published-manifest';
import { getExperienceStorefrontRuntime } from '@/lib/experience/storefront-runtime';
import { formatDisplayCurrency } from '@/lib/format-display-currency';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { getProductUrl } from '@/lib/seo-utils';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import { getCategoryProductRedirectTargetPath } from './category-product-redirect-path';
import { getProductRouteControl } from './category-product-route-control';
import {
  PRERENDER_PLACEHOLDER_PRODUCT_SLUG,
  resolveProductStaticParams,
} from './product-static-params';
import { renderCategoryProductShell } from './render-category-product-shell';
import { resolveCategoryProductPageMetadata } from './resolve-category-product-page-metadata';
import { resolveKnownOgaBasseyPdpProductPreload } from './resolve-ogabassey-pdp-product-preload';
import { startKnownOgaBasseyPdpProductPreload } from './start-ogabassey-pdp-product-preload';

function renderCategoryProductNotFoundContent(slug: string) {
  // generateMetadata keeps missing PDPs noindex/hard-not-found before render.
  // This stable body only covers render-time races after the storefront shell
  // is already streaming.
  return (
    <StorefrontRouteNotFoundContent
      backHref={isDomainIdentifier(slug) ? '/' : `/${slug}`}
      message="This product is unavailable or has moved."
      title="Product not found"
    />
  );
}

interface PageProps {
  params: Promise<{
    slug: string; // Store slug (merchant)
    category: string; // Category slug
    productSlug: string; // Product slug
  }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

export function generateStaticParams(): Promise<
  Array<{ slug: string; category: string; productSlug: string }>
> {
  return resolveProductStaticParams();
}

export function generateMetadata(props: PageProps): Promise<Metadata> {
  return resolveCategoryProductPageMetadata(props);
}

export default async function CategoryProductPage({
  params,
  searchParams,
}: PageProps) {
  const { slug, category, productSlug } = await params;
  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  if (productSlug === PRERENDER_PLACEHOLDER_PRODUCT_SLUG) {
    return renderCategoryProductNotFoundContent(slug);
  }

  // Gate only productSlug (the crash vector — it reaches `'use cache'`/Supabase
  // lookups): skip the LCP prewarm and getProductRouteControl for an unsafe
  // product slug, keeping the bounded merchant existence check so a nonexistent
  // tenant hard-404s. The category segment is NOT gated: it only feeds an
  // in-memory string comparison (hasCategoryMismatch), never a cache/DB key, so
  // a valid product under an over-long category must still reach
  // getProductRouteControl to emit the canonical-category 308 redirect.
  if (!evaluateStorefrontSlugSafety(productSlug).safe) {
    const merchant = await getRequestScopedMerchant(slug);

    if (!merchant) {
      notFound();
    }

    if (isStorefrontUnpublished(merchant)) {
      return null;
    }

    notFound();
  }

  const knownOgaBasseyProductPreload = startKnownOgaBasseyPdpProductPreload(
    slug,
    productSlug
  );
  const routeControlPromise = getProductRouteControl(
    slug,
    category,
    productSlug
  );
  const preloadedProductResourceKeyPromise =
    resolveKnownOgaBasseyPdpProductPreload(
      knownOgaBasseyProductPreload,
      routeControlPromise
    );
  const routeControl = await routeControlPromise;

  if (!routeControl) {
    const merchant = await getRequestScopedMerchant(slug);

    if (!merchant) {
      notFound();
    }

    if (isStorefrontUnpublished(merchant)) {
      return null;
    }

    notFound();
  }

  const { result: productResult, loadProductResult } = routeControl;

  if (isStorefrontUnpublished(productResult.merchant)) {
    return null;
  }

  if (!('product' in productResult)) {
    const resolvedSearchParams = await searchParams;
    permanentRedirect(
      getCategoryProductRedirectTargetPath(
        slug,
        productResult.legacyRedirectTarget,
        resolvedSearchParams
      )
    );
  }

  const { product, merchant, categoryMismatch, needsValuesRedirect } =
    productResult;

  if (categoryMismatch || needsValuesRedirect) {
    const resolvedSearchParams = await searchParams;
    permanentRedirect(
      getCategoryProductRedirectTargetPath(slug, product, resolvedSearchParams)
    );
  }

  const experience = getExperienceStorefrontRuntime()
    ? await loadPublishedExperience(merchant)
    : null;
  if (
    experience &&
    (await experienceOwnsProductRoute(
      experience.routes,
      getProductUrl(product),
      product.slug ?? productSlug
    ))
  )
    return (
      <ExperienceServerBoundary
        merchant={merchant}
        path={getProductUrl(product)}
        fallback={
          <main>
            <h1>{product.name}</h1>
            <p>
              {product.price == null
                ? 'Contact for price'
                : formatDisplayCurrency(
                    product.price,
                    resolveMerchantCurrencyConfig(merchant).code
                  )}
            </p>
          </main>
        }
      />
    );

  return renderCategoryProductShell({
    merchant,
    product,
    slug,
    productSlug,
    loadProductResult,
    searchParams,
    preloadedProductResourceKeyPromise,
  });
}
