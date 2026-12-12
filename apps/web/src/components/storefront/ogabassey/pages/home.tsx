// Template preview
import type { ProductConditionLabelPreset } from '@baci/shared/lib/product-condition';
import { LAUNCH_CAROUSEL_LIMIT } from '@baci/shared/storefront/launch-carousel';
import { prioritizeSmartphoneProducts } from '@baci/shared/storefront/prioritize-smartphone-products';
import type React from 'react';
import { Suspense } from 'react';
import type { CurrencyConfig } from '@/lib/currency';
import { normalizeRouteBasePath } from '@/lib/routes';
import { OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT } from '../config/products';
import type { HomeGridProductSort } from '../components/build-home-grid-products-endpoint';
import { buildLaunchSlides } from '../components/build-launch-slides';
import { DeferredAdUnit } from '../components/deferred-ad-unit';
import { HeroUtilityPanelGate } from '../components/hero-utility-panel-gate';
import { HeroUtilityPanelStatic } from '../components/hero-utility-panel-static';
import { HomeProductGridGate } from '../components/home-product-grid-gate';
import { HomeProductGridStaticFallback } from '../components/home-product-grid-static-fallback';
import { OGABASSEY_HOME_SECTION_RESERVE_GEOMETRY } from '../components/home-section-reserve-geometry';
import { HOMEPAGE_STRIP_AD_BOOT_DELAY_MS } from '../config/ads';
import { Hero } from '../redesign/access-home-hero';
import { AccessHeroStyle } from '../redesign/access-hero-style';
import { OwnershipSections } from '../redesign/ownership-sections';
import type { Product } from '../types';

// Define the expected props
interface HomePageProps {
  basePath?: string;
  conditionPreset?: ProductConditionLabelPreset;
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
  conditionPreset,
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
    ? buildLaunchSlides(launchProducts ?? products ?? [], routeBasePath).slice(
        0,
        LAUNCH_CAROUSEL_LIMIT
      )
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
      {/* Mission-led hero reuses the published first product and LCP image descriptor. */}
      {renderHero && (
        <>
          <AccessHeroStyle />
          <Hero basePath={routeBasePath} slides={launchSlides} />
        </>
      )}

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
          conditionPreset={conditionPreset}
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
              conditionPreset={conditionPreset}
              products={initialProducts}
              totalProductCount={resolvedTotalCount}
              initialDisplayCount={OGABASSEY_HOME_INITIAL_PRODUCT_LIMIT}
              inlineAdBreakpoints={[8, 16, 24]}
            />
          }
        />
      </Suspense>
      <OwnershipSections basePath={routeBasePath} />
      <Suspense fallback={<HeroUtilityPanelStatic />}>
        <HeroUtilityPanelGate fallback={<HeroUtilityPanelStatic />} />
      </Suspense>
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
    </>
  );
};
