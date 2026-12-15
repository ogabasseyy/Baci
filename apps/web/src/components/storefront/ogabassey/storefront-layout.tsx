import { DeferredGoogleStoreWidget } from '@/components/analytics/deferred-google-store-widget';
import { prefetchOgabasseyCdnDns } from '@/components/storefront/ogabassey/config/storefront-resource-hints';
import { StorefrontChromeRuntime } from '@/components/storefront/ogabassey/storefront-chrome-runtime';
import { ShellChromeLoading } from '@/components/storefront/ogabassey/storefront-loading-ui';
import { StorefrontShellLayout } from '@/components/storefront/ogabassey/storefront-shell-layout';
import { StorefrontSpeculationRules } from '@/components/storefront/ogabassey/storefront-speculation-rules';
import type { MerchantData } from '@/hooks/merchant/types';
import type { CategoryNavItem } from '@/lib/cached-categories';
import type React from 'react';
import { Suspense } from 'react';
import { type V2ThemeMode } from './providers/v2-theme-context';
import { OgabasseyHeaderCriticalStyle } from './storefront-header-critical-style';
import {
  getOgabasseyBasePath,
  shouldEnableOgabasseyGoogleStoreWidget,
} from './storefront-layout-utils';

interface OgabasseyStorefrontLayoutProps {
  children: React.ReactNode;
  merchant?: MerchantData;
  initialTheme?: V2ThemeMode;
  hideNavigation?: boolean;
  navigationCategories?: readonly CategoryNavItem[];
  routingMode?: 'domain' | 'path';
  preloadHeroLcpImages?: boolean;
}

export function OgabasseyStorefrontLayout({
  children,
  merchant,
  initialTheme,
  hideNavigation = false,
  navigationCategories,
  routingMode = 'path',
}: OgabasseyStorefrontLayoutProps) {
  prefetchOgabasseyCdnDns();

  const basePath = getOgabasseyBasePath(merchant?.slug, routingMode);
  const shouldEnableGoogleStoreWidget =
    shouldEnableOgabasseyGoogleStoreWidget(merchant);
  const headerLoadingFallback = hideNavigation ? null : (
    <div className="ogabassey-header-chrome-loading">
      <ShellChromeLoading />
    </div>
  );

  return (
    <>
      <OgabasseyHeaderCriticalStyle />
      {/*
        Speculation Rules (SPEC-RULES): prerender the highest-value next
        navigation (listing/home -> PDP) at moderate eagerness and prefetch the
        broader category set. Emitted layout-wide so the rules cover links on
        every storefront page; cart/checkout/account and other per-user routes
        are excluded as targets. Analytics side effects are prerender-gated.
      */}
      <StorefrontSpeculationRules basePath={basePath} />
      {merchant && (
        <DeferredGoogleStoreWidget
          merchant={merchant}
          homePath={basePath || '/'}
          enabled={shouldEnableGoogleStoreWidget}
        />
      )}

      <StorefrontShellLayout
        footerChrome={
          <Suspense fallback={<ShellChromeLoading />}>
            <StorefrontChromeRuntime
              basePath={basePath}
              hideNavigation={hideNavigation}
              merchant={merchant}
              navigationCategories={navigationCategories}
              section="footer"
            />
          </Suspense>
        }
        headerChrome={
          <Suspense fallback={headerLoadingFallback}>
            <StorefrontChromeRuntime
              basePath={basePath}
              hideNavigation={hideNavigation}
              merchant={merchant}
              section="header"
            />
          </Suspense>
        }
        initialTheme={initialTheme}
        merchant={merchant}
        overlayChrome={
          <Suspense fallback={null}>
            <StorefrontChromeRuntime
              basePath={basePath}
              hideNavigation={hideNavigation}
              merchant={merchant}
              section="overlay"
            />
          </Suspense>
        }
      >
        {children}
      </StorefrontShellLayout>
    </>
  );
}
