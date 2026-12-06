'use client';

import { usePathname } from 'next/navigation';
import type React from 'react';
import { lazy, Suspense, useRef, useState } from 'react';
import { useCartSafe } from '@/hooks/cart';
import type { MerchantData } from '@/hooks/merchant/types';
import { DeferredShellFeature } from './components/deferred-shell-feature';
import { GoogleAdManager } from './components/GoogleAdManager';
import { OfflineNotice } from './components/OfflineNotice';
import { OgabasseyNavbar as Navbar } from './layout/navbar';
import type { SemanticFooterLink } from './storefront-semantic-footer-links';
import {
  type OgabasseyChromeSection,
  shouldHideOgabasseyNavigation,
} from './storefront-layout-utils';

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
  footerRef,
  links,
}: {
  basePath: string;
  footerRef?: React.RefObject<HTMLElement | null>;
  links: SemanticFooterLink[];
}) {
  const normalizedBasePath = basePath.trim().replace(/\/+$/g, '');

  return (
    <>
      {/* Mirrors `StorefrontDeferredFooterChrome`'s above-footer `FOOTER_BANNER`
          reservation (~200px mobile / ~350px desktop) before the footer so
          activating the deferred subtree never pushes visible footer links down. */}
      <div
        aria-hidden="true"
        className="min-h-[200px] border-store-border border-t bg-store-background py-4 md:min-h-[350px]"
        data-testid="footer-ad-fallback-reserve"
      />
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
      </footer>
    </>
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
  const cart = useCartSafe();
  const isCartOpen = cart?.isCartOpen === true;
  const footerFallbackRef = useRef<HTMLElement | null>(null);
  const [overlayActivatedByInteraction, setOverlayActivatedByInteraction] =
    useState(false);
  const resolvedHideNavigation = shouldHideOgabasseyNavigation(
    pathname,
    hideNavigation
  );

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
      <DeferredShellFeature
        fallback={
          <StorefrontSemanticFooterFallback
            basePath={basePath}
            footerRef={footerFallbackRef}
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
            merchant={merchant}
          />
        </Suspense>
      </DeferredShellFeature>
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
