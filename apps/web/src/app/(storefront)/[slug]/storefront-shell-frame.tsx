import { notFound } from 'next/navigation';
import type React from 'react';
import { buildMerchantAnalyticsSettings } from '@/components/analytics/analytics-merchant-settings';
import { GoogleAnalytics } from '@/components/analytics/google-analytics';
import { StorefrontPixels } from '@/components/analytics/storefront-pixels';
import { StorefrontShellAnalyticsProvider } from '@/components/analytics/storefront-shell-analytics-context';
import { ChatwootWidget } from '@/components/storefront/chatwoot-widget';
import { DeferredCookieConsent } from '@/components/storefront/deferred-cookie-consent';
import { DeferredPageViewTracker } from '@/components/storefront/deferred-page-view-tracker';
import { WebMcpStorefrontTools } from '@/components/storefront/webmcp-storefront-tools';
import { StorefrontCartProvider } from '@/hooks/cart/storefront-cart-provider';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import { getStorefrontChatwootWidgetConfig } from '@/lib/chatwoot/storefront-widget-config';
import { getExperienceStorefrontRuntime } from '@/lib/experience/storefront-runtime';
import { merchantHasFeature } from '@/lib/merchant-has-feature';
import { ExperienceStorefrontLayout } from './experience-storefront-layout';
import { StorefrontLayoutRenderer } from './storefront-layout-renderer';
import type { getStorefrontShellSnapshot } from './storefront-shell-snapshot';

export function StorefrontShellFrame({
  children,
  preloadHeroLcpImages,
  shellSnapshot,
}: {
  children: React.ReactNode;
  preloadHeroLcpImages: boolean;
  shellSnapshot: Awaited<ReturnType<typeof getStorefrontShellSnapshot>>;
}) {
  if (!shellSnapshot) {
    notFound();
  }

  const { merchant, navigationCategories, routingMode } = shellSnapshot;
  const merchantSlug = merchant.slug || '';
  const chatwootConfig = getStorefrontChatwootWidgetConfig(merchant.id);
  const analyticsSettings = buildMerchantAnalyticsSettings(merchant);
  const pixelSettings = {
    ...analyticsSettings,
    chatgpt_pixel_id: shellSnapshot.chatgptPixelId,
    chatgptMerchantId: merchant.id,
  };
  const Layout = getExperienceStorefrontRuntime()
    ? ExperienceStorefrontLayout
    : StorefrontLayoutRenderer;

  return (
    <StorefrontMerchantProvider
      slug={merchantSlug}
      shellSnapshot={shellSnapshot}
    >
      <StorefrontCartProvider
        enableSmartCartPro
        merchantId={merchant.id}
        merchantSlug={merchantSlug}
        sharedCartEnabled={
          merchantHasFeature(merchant, 'shared_cart') ||
          merchantHasFeature(merchant, 'edge_anonymous_cart')
        }
        sharedCartAccountsEnabled={
          merchantHasFeature(merchant, 'shared_cart') &&
          merchantHasFeature(merchant, 'shared_cart_accounts')
        }
        sharedCartRealtimeEnabled={
          merchantHasFeature(merchant, 'shared_cart') &&
          merchantHasFeature(merchant, 'shared_cart_realtime')
        }
        deferValidationUntilIdle
      >
        <WebMcpStorefrontTools
          merchantId={merchant.id}
          merchantSlug={merchantSlug}
        />
        {analyticsSettings?.google_analytics_id ? (
          <GoogleAnalytics
            measurementId={analyticsSettings.google_analytics_id}
          />
        ) : null}
        <StorefrontPixels settings={pixelSettings} />
        <DeferredPageViewTracker merchantId={merchant.id} />
        {/*
          Global Layout Wrapper logic:
          - Keeps layout persistent across route changes (seamless navigation)
          - Prevents header flashing/re-rendering
        */}
        <ChatwootWidget
          storefrontSlug={merchantSlug ?? undefined}
          config={
            chatwootConfig && merchantSlug
              ? { ...chatwootConfig, storeSlug: merchantSlug }
              : null
          }
        >
          <Layout
            merchant={merchant}
            navigationCategories={navigationCategories}
            preloadHeroLcpImages={preloadHeroLcpImages}
            routingMode={routingMode}
          >
            <StorefrontShellAnalyticsProvider>
              {children}
            </StorefrontShellAnalyticsProvider>
          </Layout>
        </ChatwootWidget>
        <DeferredCookieConsent merchantSlug={merchantSlug} />
      </StorefrontCartProvider>
    </StorefrontMerchantProvider>
  );
}
