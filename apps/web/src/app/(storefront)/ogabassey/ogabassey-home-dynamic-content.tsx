import { getSantaHolidayState } from '@baci/shared/lib/santa-holiday';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { buildMerchantAnalyticsSettings } from '@/components/analytics/analytics-merchant-settings';
import { AnalyticsPixelProvider } from '@/components/analytics/analytics-pixel-provider';
import { OGABASSEY_HOME_SECTION_RESERVE_GEOMETRY } from '@/components/storefront/ogabassey/components/home-section-reserve-geometry';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { BLACK_FRIDAY_PRODUCT_SLUGS } from '@/config/ogabassey-black-friday';
import { getStorefrontNavigationCategories } from '@/lib/cached-categories';
import {
  getCachedStorefrontHomeProducts,
  type getRequestScopedMerchant,
} from '@/lib/cached-data';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { OgabasseyHolidayHomeBanners } from './ogabassey-holiday-home-banners';
import { OgabasseyHomeDiscoverySection } from './ogabassey-home-discovery-section';
import { loadOgabasseyLaunchProducts } from './ogabassey-home-launch-products';
import { OgabasseyHomeProductSection } from './ogabassey-home-product-section';

type OgabasseyMerchant = NonNullable<
  Awaited<ReturnType<typeof getRequestScopedMerchant>>
>;

interface OgabasseyHomeDynamicContentProps {
  merchant: OgabasseyMerchant;
  pathPrefix: string;
}

async function HolidayBannersRuntime({ pathPrefix }: { pathPrefix: string }) {
  await connection();
  return (
    <OgabasseyHolidayHomeBanners
      pathPrefix={pathPrefix}
      initialState={getSantaHolidayState()}
      hasFestiveDeals={BLACK_FRIDAY_PRODUCT_SLUGS.length > 0}
    />
  );
}

/**
 * Below-fold homepage content, split into independently-streaming halves.
 *
 * Every leg starts here without awaiting (OgaBassey surfaces the most
 * recently updated devices first; smartphones are still pinned to the front
 * downstream via prioritizeSmartphoneProducts). Each Suspense boundary below
 * flushes the moment its own inputs resolve, so a slow category or launch
 * leg can no longer hold the SEO-critical product grid out of the streamed
 * HTML — the grid needs only the home-product feed, while the discovery
 * links and JSON-LD wait for the enrichment legs. Crawlers still receive the
 * fully rendered page. Both boundaries reserve median geometry (product
 * grid, discovery card) instead of null fallbacks, so whichever leg loses
 * the race inserts near-exact instead of shifting a viewport-visible
 * footer. No spinners below the fold — reserves are empty, aria-hidden
 * space only.
 */
export function OgabasseyHomeDynamicContent({
  merchant,
  pathPrefix,
}: OgabasseyHomeDynamicContentProps) {
  const merchantCurrency = resolveMerchantCurrencyConfig(merchant);
  const productsPromise = getCachedStorefrontHomeProducts(
    merchant.id,
    'recent'
  );
  const categoriesPromise = getStorefrontNavigationCategories(merchant.id);
  // JSON-LD coverage only. loadOgabasseyLaunchProducts is best-effort (never
  // rejects), so a launch feed failure degrades to empty schema coverage
  // instead of failing the page.
  const launchProductsPromise = loadOgabasseyLaunchProducts(
    merchant.id,
    merchantCurrency
  );

  return (
    <>
      <AnalyticsPixelProvider
        merchant={buildMerchantAnalyticsSettings(merchant)}
      />
      {merchant.id === OGABASSEY_MERCHANT_ID && merchant.is_published ? (
        <Suspense fallback={null}>
          <HolidayBannersRuntime pathPrefix={pathPrefix} />
        </Suspense>
      ) : null}
      <Suspense
        fallback={
          <div
            aria-hidden="true"
            className="ogabassey-home-products"
            data-ogabassey-product-reserve="true"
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
        <OgabasseyHomeProductSection
          merchant={merchant}
          pathPrefix={pathPrefix}
          productsPromise={productsPromise}
        />
      </Suspense>
      <Suspense
        fallback={
          <div
            aria-hidden="true"
            className="mx-auto mt-8 max-w-[1400px] px-4 md:px-6"
            data-ogabassey-discovery-reserve="true"
          >
            <div
              className={
                OGABASSEY_HOME_SECTION_RESERVE_GEOMETRY.discovery.minHeightClass
              }
              style={OGABASSEY_HOME_SECTION_RESERVE_GEOMETRY.discovery.style}
            />
          </div>
        }
      >
        <OgabasseyHomeDiscoverySection
          categoriesPromise={categoriesPromise}
          launchProductsPromise={launchProductsPromise}
          merchant={merchant}
          pathPrefix={pathPrefix}
          productsPromise={productsPromise}
        />
      </Suspense>
    </>
  );
}
