'use client';

import { type ReactNode, useEffect, useState } from 'react';
import { DeferredDetailsSkeleton } from '@/components/storefront/ogabassey/pages/product-details-page/deferred-details-skeleton';
import { useViewportActivation } from '@/components/storefront/use-viewport-activation';
import type { OgabasseyPdpDeferredTabProduct } from './deferred-product-payload';

/**
 * The below-fold product tabs are loaded with a RUNTIME `import()` inside
 * the activation effect rather than a top-level `next/dynamic`. A static
 * `dynamic(() => import('...product-details-page'))` is statically discovered
 * by Next, which injects a `<link rel="preload" as="style">` for the page's
 * deferred CSS chunk (`storefront-ogabassey-pdp-deferred.css`) into the initial
 * document head. Because this island is viewport-gated, that stylesheet is
 * preloaded but never evaluated on load — Lighthouse flags it as an unused
 * preload and it competes for mobile bandwidth on the critical path. Loading
 * the chunk only once `isActive` keeps Next from discovering (and preheading)
 * it, deferring the CSS entirely until the details are actually needed.
 */
type DeferredTabsComponent =
  (typeof import('./deferred-tabs.client'))['OgabasseyPdpDeferredTabsClient'];

type DeferredTabsLoader = () => Promise<{
  OgabasseyPdpDeferredTabsClient: DeferredTabsComponent;
}>;

function loadDeferredTabs() {
  return import('./deferred-tabs.client');
}

function hasReviewDeepLinkIntent(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  if (window.location.hash === '#reviews') {
    return true;
  }
  return new URLSearchParams(window.location.search).get('review') === '1';
}

interface OgabasseyPdpDeferredDetailClientProps {
  descriptionSlot?: ReactNode;
  productData: OgabasseyPdpDeferredTabProduct;
  loadDetailsComponent?: DeferredTabsLoader;
  storeSlug: string;
}

export function OgabasseyPdpDeferredDetailClient({
  descriptionSlot,
  productData,
  loadDetailsComponent = loadDeferredTabs,
  storeSlug,
}: OgabasseyPdpDeferredDetailClientProps) {
  const { ref, isActive } = useViewportActivation<HTMLDivElement>({
    deferUntilLcp: true,
    rootMargin: '200px 0px',
    timeoutMs: 8000,
  });
  const [deepLinkActive, setDeepLinkActive] = useState(false);
  const [DetailComponent, setDetailComponent] =
    useState<DeferredTabsComponent | null>(null);
  const [hasLoadError, setHasLoadError] = useState(false);

  useEffect(() => {
    const activateIfReviewDeepLink = () => {
      if (hasReviewDeepLinkIntent()) {
        setDeepLinkActive(true);
      }
    };
    activateIfReviewDeepLink();
    window.addEventListener('hashchange', activateIfReviewDeepLink);
    return () => {
      window.removeEventListener('hashchange', activateIfReviewDeepLink);
    };
  }, []);

  const shouldLoadTabs = isActive || deepLinkActive;

  useEffect(() => {
    if (!shouldLoadTabs || DetailComponent) {
      return;
    }
    let cancelled = false;
    setHasLoadError(false);
    void loadDetailsComponent()
      .then((mod) => {
        if (!cancelled) {
          setDetailComponent(() => mod.OgabasseyPdpDeferredTabsClient);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHasLoadError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [shouldLoadTabs, DetailComponent, loadDetailsComponent]);

  const isTabsMounted = shouldLoadTabs && DetailComponent !== null;

  return (
    <div
      ref={ref}
      id={isTabsMounted ? undefined : 'reviews'}
      data-ogabassey-pdp-deferred-detail-client
    >
      {isTabsMounted && DetailComponent ? (
        <DetailComponent
          descriptionSlot={descriptionSlot}
          productData={productData}
          storeSlug={storeSlug}
        />
      ) : (
        <>
          {descriptionSlot ? (
            <div data-ogabassey-pdp-deferred-description-container>
              <div data-ogabassey-pdp-deferred-description-panel>
                {descriptionSlot}
                {hasLoadError ? (
                  <div
                    data-ogabassey-pdp-deferred-description-error
                    role="alert"
                  >
                    Product details could not be loaded. Refresh to try again.
                  </div>
                ) : null}
              </div>
            </div>
          ) : hasLoadError ? (
            <div data-ogabassey-pdp-deferred-description-error role="alert">
              Product details could not be loaded. Refresh to try again.
            </div>
          ) : null}
          {hasLoadError ? null : <DeferredDetailsSkeleton />}
        </>
      )}
    </div>
  );
}
