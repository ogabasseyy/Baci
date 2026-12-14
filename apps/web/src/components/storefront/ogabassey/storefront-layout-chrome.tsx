'use client';

import { usePathname } from 'next/navigation';
import type React from 'react';
import { lazy, Suspense, useRef, useState } from 'react';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { useCartOpen } from '@/hooks/cart';
import type { MerchantData } from '@/hooks/merchant/types';
import { AppStoreBadges } from './components/AppStoreBadges';
import { DeferredShellFeature } from './components/deferred-shell-feature';
import { GoogleAdManager } from './components/GoogleAdManager';
import { OfflineNotice } from './components/OfflineNotice';
import {
  type OgabasseyChromeSection,
  shouldHideOgabasseyFooterAd,
  shouldHideOgabasseyNavigation,
} from './storefront-layout-utils';
import type { SemanticFooterLink } from './storefront-semantic-footer-links';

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

function StorefrontSemanticFooterFallback({
  basePath,
  showAppBadges,
  footerRef,
  hideFooterAd = false,
  links,
}: {
  basePath: string;
  showAppBadges: boolean;
  footerRef?: React.RefObject<HTMLElement | null>;
  hideFooterAd?: boolean;
  links: SemanticFooterLink[];
}) {
  const normalizedBasePath = basePath.trim().replace(/\/+$/g, '');

  return (
    <>
      {/* Mirrors `StorefrontDeferredFooterChrome`'s above-footer `FOOTER_BANNER`
          reservation (~200px mobile / ~350px desktop) before the footer so
          activating the deferred subtree never pushes visible footer links down. */}
      {!hideFooterAd && (
        <div
          aria-hidden="true"
          className="min-h-[200px] border-store-border border-t bg-store-background py-4 md:min-h-[350px]"
          data-testid="footer-ad-fallback-reserve"
        />
      )}
      <footer
        ref={footerRef}
        aria-label="Semantic storefront footer"
        // Reserves the Ogabassey `<Footer />` height below the pre-footer ad
        // wrapper (`200+900 = 1100px`, `350+560 = 910px`, `350+420 = 770px`).
        className="min-h-[900px] border-store-border border-t bg-store-background px-4 py-8 text-store-background-text md:min-h-[560px] lg:min-h-[420px]"
      >
        <nav
          aria-label="Footer navigation"
          className="mx-auto flex max-w-[1400px] flex-wrap gap-x-6 gap-y-3 text-sm"
        >
          {links.map(([label, path]) => (
            <a
              className="inline-flex min-h-6 min-w-6 items-center justify-center text-store-background-text/75 underline-offset-4 hover:text-store-primary hover:underline"
              href={`${normalizedBasePath}${path}`}
              key={path}
            >
              {label}
            </a>
          ))}
        </nav>
        {showAppBadges && (
          <div className="mx-auto mt-6 max-w-[1400px]">
            <AppStoreBadges />
          </div>
        )}
      </footer>
    </>
  );
}

function DeferredFooter({
  basePath,
  hideFooterAd = false,
  merchant,
  semanticFooterLinks = [],
}: Pick<
  OgabasseyLayoutChromeProps,
  'basePath' | 'merchant' | 'semanticFooterLinks'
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
