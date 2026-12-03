import { Suspense } from 'react';
import * as ReactDOM from 'react-dom';
import { buildMerchantAnalyticsSettings } from '@/components/analytics/analytics-merchant-settings';
import { DeferredGoogleStoreWidget } from '@/components/analytics/deferred-google-store-widget';
import { DeferredStorefrontPixels } from '@/components/analytics/deferred-storefront-pixels';
import { GoogleAnalytics } from '@/components/analytics/google-analytics';
import { DeferredCookieConsent } from '@/components/storefront/deferred-cookie-consent';
import { DeferredPageViewTracker } from '@/components/storefront/deferred-page-view-tracker';
import { OGABASSEY_CDN_ORIGIN } from '@/components/storefront/ogabassey/config/storefront-origins';
import { StorefrontChromeRuntime } from '@/components/storefront/ogabassey/storefront-chrome-runtime';
import {
  getOgabasseyBasePath,
  shouldEnableOgabasseyGoogleStoreWidget,
} from '@/components/storefront/ogabassey/storefront-layout-utils';
import { ShellChromeLoading } from '@/components/storefront/ogabassey/storefront-loading-ui';
import { StorefrontSpeculationRules } from '@/components/storefront/ogabassey/storefront-speculation-rules';
import { WebMcpStorefrontTools } from '@/components/storefront/webmcp-storefront-tools';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import type { StorefrontShellSnapshot } from '@/hooks/merchant/types';
import { StorefrontNativeChromeSlot } from './storefront-native-chrome-slot';

/**
 * Renders streamed analytics pixels, CDN preconnect hints, and deferred
 * OgaBassey footer/overlay chrome for resolved tenants.
 */
export function StorefrontBridgeHeadEffects({
  deferPixelsUntilLcp = false,
  shellSnapshot,
}: {
  deferPixelsUntilLcp?: boolean;
  shellSnapshot: StorefrontShellSnapshot;
}) {
  const { merchant, routingMode } = shellSnapshot;
  const merchantSlug = merchant.slug || '';
  const analyticsSettings = buildMerchantAnalyticsSettings(merchant);
  const pixelSettings = {
    ...analyticsSettings,
    chatgpt_pixel_id: shellSnapshot.chatgptPixelId,
  };
  const isOgabassey = merchant.template_id === OGABASSEY_TEMPLATE_ID;
  const basePath = isOgabassey
    ? getOgabasseyBasePath(merchant.slug, routingMode)
    : '';
  const shouldEnableGoogleStoreWidget = isOgabassey
    ? shouldEnableOgabasseyGoogleStoreWidget(merchant)
    : false;

  if (isOgabassey) {
    ReactDOM.prefetchDNS(OGABASSEY_CDN_ORIGIN);
    ReactDOM.preconnect(OGABASSEY_CDN_ORIGIN);
  }

  return (
    <>
      <WebMcpStorefrontTools
        merchantId={merchant.id}
        merchantSlug={merchantSlug}
      />
      {analyticsSettings?.google_analytics_id ? (
        <GoogleAnalytics
          measurementId={analyticsSettings.google_analytics_id}
        />
      ) : null}
      <DeferredStorefrontPixels
        deferUntilLcp={deferPixelsUntilLcp}
        settings={pixelSettings}
      />
      <DeferredPageViewTracker merchantId={merchant.id} />
      <DeferredCookieConsent />
      {isOgabassey ? (
        <StorefrontNativeChromeSlot>
          <StorefrontSpeculationRules basePath={basePath} />
          <DeferredGoogleStoreWidget
            enabled={shouldEnableGoogleStoreWidget}
            homePath={basePath || '/'}
            merchant={merchant}
          />
          <div className="storefront-footer-slot">
            <Suspense fallback={<ShellChromeLoading />}>
              <StorefrontChromeRuntime
                basePath={basePath}
                merchant={merchant}
                section="footer"
              />
            </Suspense>
            <Suspense fallback={null}>
              <StorefrontChromeRuntime
                basePath={basePath}
                merchant={merchant}
                section="overlay"
              />
            </Suspense>
          </div>
        </StorefrontNativeChromeSlot>
      ) : null}
    </>
  );
}
