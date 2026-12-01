// Template preview
import { LAUNCH_CAROUSEL_LIMIT } from '@baci/shared/storefront/launch-carousel';
import { prioritizeSmartphoneProducts } from '@baci/shared/storefront/prioritize-smartphone-products';
import type React from 'react';
import { Suspense } from 'react';
import type { CurrencyConfig } from '@/lib/currency';
import { normalizeRouteBasePath } from '@/lib/routes';
import { OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT } from '../config/products';
import type { Product } from '../types';
import type { HomeGridProductSort } from '../components/build-home-grid-products-endpoint';
import { buildLaunchSlides } from '../components/build-launch-slides';
import { DeferredAdUnit } from '../components/deferred-ad-unit';
import { HomeProductGridGate } from '../components/home-product-grid-gate';
import { HomeProductGridStaticFallback } from '../components/home-product-grid-static-fallback';
import { OGABASSEY_HOME_SECTION_RESERVE_GEOMETRY } from '../components/home-section-reserve-geometry';
import { Hero } from '../components/Hero';
import { HOMEPAGE_STRIP_AD_BOOT_DELAY_MS } from '../config/ads';

// Define the expected props
interface HomePageProps {
  basePath?: string;
  merchantId?: string;
  storeSlug?: string;
  currency?: CurrencyConfig;
  homeSort?: HomeGridProductSort;
  products?: Product[];
  totalProductCount?: number;
  /** Newly-released / pinned launch devices, newest-first, pre-selected upstream. */
  launchProducts?: Product[];
  categories?: { name: string; slug: string }[];
  renderHero?: boolean;
}

export const OgabasseyHomePage: React.FC<HomePageProps> = ({
  basePath,
  merchantId,
  storeSlug,
  currency,
  homeSort,
  products,
  totalProductCount,
  launchProducts,
  renderHero = true,
}) => {
  const routeBasePath = normalizeRouteBasePath(
    basePath ?? (storeSlug ? `/${storeSlug}` : '')
  );
  // Prefer the upstream-selected launch products (pinned + newest); fall back to
  // the home product feed so callers that don't pass `launchProducts` (e.g. the
  // generic storefront renderer) still render a product carousel rather than an
  // empty slot now that the old promo banner is gone.
  const launchSlides = renderHero
    ? buildLaunchSlides(
        launchProducts ?? products ?? [],
        routeBasePath
      ).slice(0, LAUNCH_CAROUSEL_LIMIT)
    : [];
  const canFetchRemoteFeed = Boolean(merchantId || storeSlug);
  const prioritizedProducts = products
    ? prioritizeSmartphoneProducts(products)
    : undefined;
  const initialProducts = canFetchRemoteFeed
    ? prioritizedProducts?.slice(0, OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT)
    : prioritizedProducts;
  const resolvedTotalCount = canFetchRemoteFeed
    ? typeof totalProductCount === 'number'
      ? Math.max(totalProductCount, prioritizedProducts?.length ?? 0)
      : prioritizedProducts?.length
    : prioritizedProducts?.length;
  const remainingProductIds =
    canFetchRemoteFeed &&
    merchantId &&
    prioritizedProducts &&
    prioritizedProducts.length > OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT
      ? prioritizedProducts
          .slice(OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT)
          .map((product) => String(product.id))
      : undefined;

  return (
    <>
      {/* Product-driven hero: the big slot + side cards surface real launch
          devices (pinned A27 / Power 80, then newest), each deep-linking to its
          PDP. Replaces the old hardcoded promo banner. The first hero image is
          the eager LCP element; see Hero/hero-desktop-grid. */}
      {renderHero && <Hero slides={launchSlides} />}

      {/* Ad Placement: Homepage Strip */}
      <div className="max-w-[1400px] mx-auto px-4 md:px-6 py-4">
        <DeferredAdUnit
          activateOnInteraction
          activateOnScroll
          deferInteractionActivationUntilNextPaint
          placementKey="HOMEPAGE_STRIP"
          bootDelayMs={HOMEPAGE_STRIP_AD_BOOT_DELAY_MS}
          timeoutMs={0}
        />
      </div>

      {/* Suspense boundary keeps the featured-products client gate chunks out
          of <head> (~31 KB JS saved from the critical path). An explicit
          1200px inline-styled fallback is required on <Suspense> because Fizz
          suspends the client gate while its RSC Flight props stream; a bare
          <Suspense> without a fallback collapses the outer 1200px product
          reserve to 0px mid-stream and pulls the discovery section into the
          mobile viewport for a 0.11 layout shift. */}
      <Suspense
        fallback={
          <div
            aria-hidden="true"
            className="ogabassey-home-products"
            data-ogabassey-grid-gate-reserve="true"
          >
            <div
              className={
                OGABASSEY_HOME_SECTION_RESERVE_GEOMETRY.product.minHeightClass
              }
              style={OGABASSEY_HOME_SECTION_RESERVE_GEOMETRY.product.style}
            />
          </div>
        }
      >
        <HomeProductGridGate
          basePath={routeBasePath}
          currency={currency}
          homeSort={homeSort}
          merchantId={merchantId}
          remainingProductIds={remainingProductIds}
          storeSlug={storeSlug}
          products={initialProducts}
          totalProductCount={resolvedTotalCount}
          initialDisplayCount={OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT}
          inlineAdBreakpoints={[8, 16, 24]}
          fallback={
            <HomeProductGridStaticFallback
              basePath={routeBasePath}
              products={initialProducts}
              totalProductCount={resolvedTotalCount}
              initialDisplayCount={OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT}
              inlineAdBreakpoints={[8, 16, 24]}
            />
          }
        />
      </Suspense>
    </>
  );
};
