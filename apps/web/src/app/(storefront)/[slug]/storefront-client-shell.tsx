'use client';

import type React from 'react';
import { startTransition, useState } from 'react';
import { StorefrontShellAnalyticsProvider } from '@/components/analytics/storefront-shell-analytics-context';
import { ChatwootWidget } from '@/components/storefront/chatwoot-widget';
import { OgabasseyLayoutProviders } from '@/components/storefront/ogabassey/storefront-layout-providers';
import type { StorefrontAppearance } from '@/components/storefront/storefront-appearance';
import { StorefrontThemeProvider } from '@/components/storefront/storefront-theme-provider';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import { StorefrontCartProvider } from '@/hooks/cart/storefront-cart-provider';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import { merchantHasFeature } from '@/lib/merchant-has-feature';
import { StorefrontRouteChromeBody } from './storefront-route-chrome-body';
import {
  type PublishBridgeState,
  StorefrontShellBridgeContext,
  type StorefrontShellBridgeState,
} from './storefront-shell-bridge-context';

/**
 * Persistent client shell for the storefront `[slug]` root layout. Keeps route
 * children committed in the static shell while streaming header/tenant state.
 */
export function StorefrontClientShell({
  children,
  dynamicSlot,
  experienceRuntimeEnabled = false,
  fallbackAppearance,
  headerSlot,
}: {
  children: React.ReactNode;
  dynamicSlot: React.ReactNode;
  experienceRuntimeEnabled?: boolean;
  fallbackAppearance: StorefrontAppearance;
  headerSlot: React.ReactNode;
}) {
  const [bridgeState, setBridgeState] =
    useState<StorefrontShellBridgeState | null>(null);

  // On first binding there is no previous tenant to retire. Let React
  // hydrate streamed boundaries without synchronously retrying the entire
  // tree. Later tenant switches, Experience gates and revocations stay urgent.
  const [publish] = useState((): PublishBridgeState => {
    let first = true;
    return (next) => {
      const initial = first;
      first = false;
      if (
        initial &&
        next?.kind === 'ready' &&
        next.appearance.variant === 'ogabassey' &&
        next.experienceState.status === 'none'
      ) {
        startTransition(() => setBridgeState(next));
      } else {
        setBridgeState(next);
      }
    };
  });

  const readyState = bridgeState?.kind === 'ready' ? bridgeState : null;
  const shellSnapshot = readyState?.shellSnapshot ?? null;
  const merchant = shellSnapshot?.merchant ?? null;
  const activeAppearance = bridgeState?.appearance ?? fallbackAppearance;
  const isOgabasseyTemplate = merchant?.template_id === OGABASSEY_TEMPLATE_ID;
  const merchantSlug = merchant?.slug ?? null;
  const enableOgabasseyProviders = readyState
    ? isOgabasseyTemplate
    : bridgeState?.kind === 'unpublished'
      ? false
      : activeAppearance.variant === 'ogabassey';

  return (
    <StorefrontShellBridgeContext.Provider value={publish}>
      <StorefrontThemeProvider
        appearance={activeAppearance}
        scopeDocument={bridgeState !== null}
      >
        <StorefrontMerchantProvider
          loading={!shellSnapshot}
          shellSnapshot={shellSnapshot}
          slug={merchantSlug ?? ''}
        >
          <StorefrontCartProvider
            awaitingTenantBinding={!readyState}
            deferValidationUntilIdle
            enableSmartCartPro
            merchantId={merchant?.id ?? null}
            merchantSlug={merchantSlug}
            sharedCartAccountsEnabled={
              merchant
                ? merchantHasFeature(merchant, 'shared_cart') &&
                  merchantHasFeature(merchant, 'shared_cart_accounts')
                : false
            }
            sharedCartEnabled={
              merchant
                ? merchantHasFeature(merchant, 'shared_cart') ||
                  merchantHasFeature(merchant, 'edge_anonymous_cart')
                : false
            }
            sharedCartRealtimeEnabled={
              merchant
                ? merchantHasFeature(merchant, 'shared_cart') &&
                  merchantHasFeature(merchant, 'shared_cart_realtime')
                : false
            }
          >
            <OgabasseyLayoutProviders enabled={enableOgabasseyProviders}>
              <ChatwootWidget
                storefrontSlug={merchantSlug ?? undefined}
                config={readyState?.chatwootConfig ?? null}
                configPending={bridgeState === null}
              >
                <StorefrontRouteChromeBody
                  bridgeState={bridgeState}
                  dynamicSlot={dynamicSlot}
                  experienceRuntimeEnabled={experienceRuntimeEnabled}
                  headerSlot={headerSlot}
                  shellSnapshot={shellSnapshot}
                >
                  <StorefrontShellAnalyticsProvider>
                    {children}
                  </StorefrontShellAnalyticsProvider>
                </StorefrontRouteChromeBody>
              </ChatwootWidget>
            </OgabasseyLayoutProviders>
          </StorefrontCartProvider>
        </StorefrontMerchantProvider>
      </StorefrontThemeProvider>
    </StorefrontShellBridgeContext.Provider>
  );
}
