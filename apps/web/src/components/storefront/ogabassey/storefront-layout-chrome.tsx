'use client';

import { usePathname } from 'next/navigation';
import { lazy, Suspense, useRef, useState } from 'react';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { useCartOpen } from '@/hooks/cart';
import type { MerchantData } from '@/hooks/merchant/types';
import type { SemanticFooterLink } from './build-footer-category-links';
import { DeferredShellFeature } from './components/deferred-shell-feature';
import { GoogleAdManager } from './components/GoogleAdManager';
import { OfflineNotice } from './components/OfflineNotice';
import {
  type OgabasseyChromeSection,
  shouldHideOgabasseyFooterAd,
  shouldHideOgabasseyNavigation,
} from './storefront-layout-utils';
import { StorefrontSemanticFooterFallback } from './storefront-semantic-footer-fallback';

// The existing header Suspense boundary streams the server-rendered navbar.
// Footer and overlay slots need no navigation code to hydrate.
const Navbar = lazy(async () => {
  const module = await import('./layout/navbar');
  return { default: module.OgabasseyNavbar };
});

const StorefrontDeferredFooterChrome = lazy(async () => {
  const module = await import('./storefront-deferred-footer-chrome');
  return { default: module.StorefrontDeferredFooterChrome };
});

const StorefrontDeferredOverlayChrome = lazy(async () => {
  const module = await import('./storefront-deferred-overlay-chrome');
  return { default: module.StorefrontDeferredOverlayChrome };
});

interface OgabasseyLayoutChromeProps {
  merchant?: MerchantData;
  basePath: string;
  categoryFooterLinks?: SemanticFooterLink[];
  /**
   * Force the nav chrome hidden regardless of route. Intended as an
   * escape hatch (e.g. iframe embeds). When `false`/omitted, hide
   * state is derived from the current pathname via `usePathname()`
   * so it stays reactive across client-side route changes — the
   * persistent storefront shell doesn't unmount, so a server-computed
   * value would go stale.
   */
  hideNavigation?: boolean;
  section: OgabasseyChromeSection;
  semanticFooterLinks?: SemanticFooterLink[];
}

export type OgabasseyLayoutChromeSection = OgabasseyChromeSection;

function DeferredFooter({
  basePath,
  categoryFooterLinks,
  hideFooterAd = false,
  merchant,
  semanticFooterLinks = [],
}: Pick<
  OgabasseyLayoutChromeProps,
  'basePath' | 'categoryFooterLinks' | 'merchant' | 'semanticFooterLinks'
> & {
  hideFooterAd?: boolean;
}) {
  const isCartOpen = useCartOpen();
  const footerFallbackRef = useRef<HTMLElement | null>(null);

  return (
    <DeferredShellFeature
      fallback={
        <StorefrontSemanticFooterFallback
          basePath={basePath}
          categoryLinks={categoryFooterLinks}
          footerRef={footerFallbackRef}
          showAppBadges={merchant?.id === OGABASSEY_MERCHANT_ID}
          hideFooterAd={hideFooterAd}
          links={semanticFooterLinks}
        />
      }
      timeoutMs={8000}
      activateOnIdle={false}
      activateOnInteraction
      activateOnScroll
      activateImmediately={isCartOpen}
      deferTimeoutUntilLcp
      deferInteractionActivationUntilNextPaint
      viewportTargetRef={footerFallbackRef}
    >
      <Suspense
        fallback={
          <>
            <StorefrontSemanticFooterFallback
              basePath={basePath}
              categoryLinks={categoryFooterLinks}
              showAppBadges={merchant?.id === OGABASSEY_MERCHANT_ID}
              hideFooterAd={hideFooterAd}
              links={semanticFooterLinks}
            />
            {isCartOpen && (
              <output
                aria-label="Loading cart"
                className="fixed inset-y-0 right-0 z-[60] w-screen max-w-md bg-[var(--store-background)] shadow-2xl"
              />
            )}
          </>
        }
      >
        <StorefrontDeferredFooterChrome
          basePath={basePath}
          categoryLinks={categoryFooterLinks}
          hideFooterAd={hideFooterAd}
          merchant={merchant}
        />
      </Suspense>
    </DeferredShellFeature>
  );
}

export function OgabasseyLayoutChrome({
  merchant,
  basePath,
  categoryFooterLinks,
  hideNavigation = false,
  section,
  semanticFooterLinks = [],
}: OgabasseyLayoutChromeProps) {
  const pathname = usePathname();
  const [overlayActivatedByInteraction, setOverlayActivatedByInteraction] =
    useState(false);
  const resolvedHideNavigation = shouldHideOgabasseyNavigation(
    pathname,
    hideNavigation
  );
  const resolvedHideFooterAd = shouldHideOgabasseyFooterAd(pathname, basePath);

  if (section === 'header') {
    return (
      <>
        <GoogleAdManager merchantSlug={merchant?.slug} />
        {!resolvedHideNavigation && (
          <Navbar merchantId={merchant?.id} storeSlug={basePath} />
        )}
      </>
    );
  }

  if (section === 'footer') {
    if (resolvedHideNavigation) {
      return null;
    }

    return (
      <DeferredFooter
        basePath={basePath}
        categoryFooterLinks={categoryFooterLinks}
        hideFooterAd={resolvedHideFooterAd}
        merchant={merchant}
        semanticFooterLinks={semanticFooterLinks}
      />
    );
  }

  return (
    <>
      <OfflineNotice />
      <DeferredShellFeature
        timeoutMs={6000}
        activateOnIdle={false}
        activateOnInteraction
        activateOnScroll
        deferTimeoutUntilLcp
        deferInteractionActivationUntilNextPaint
        onInteractionActivate={() => setOverlayActivatedByInteraction(true)}
      >
        <Suspense fallback={null}>
          <StorefrontDeferredOverlayChrome
            initialEngaged={overlayActivatedByInteraction}
          />
        </Suspense>
      </DeferredShellFeature>
    </>
  );
}
