'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { useCookieConsent } from '@/components/storefront/use-cookie-consent';
import { useDeferredActivation } from './deferred-shell-feature';
import { setGoogleAdManagerPath } from './gpt-tag-configuration';
import { observeGptPageLifecycle } from './gpt-page-lifecycle';
import { isEditorialOutOfPageRoute } from './is-editorial-out-of-page-route';
import { isOgabasseyAdTenant } from './is-ogabassey-ad-tenant';
import type { MountEditorialOutOfPageAdsOptions } from './mount-editorial-out-of-page-ads';

// Matches `useCookieConsentController`'s 200ms close animation + 50ms buffer so
// the bottom anchor never overlaps a closing consent dialog.
const COOKIE_CONSENT_CLOSE_SETTLE_MS = 250;

interface GoogleAdManagerProps {
  merchantSlug?: string | null;
}

function mountDeferredEditorialAds(options: MountEditorialOutOfPageAdsOptions) {
  let disposed = false;
  let cleanup: (() => void) | undefined;

  void import('./mount-editorial-out-of-page-ads')
    .then(({ mountEditorialOutOfPageAds }) => {
      if (!disposed) cleanup = mountEditorialOutOfPageAds(options);
    })
    .catch(() => {
      // Editorial ads are optional when the chunk is unavailable.
    });

  return () => {
    disposed = true;
    cleanup?.();
  };
}

export const GoogleAdManager = ({ merchantSlug }: GoogleAdManagerProps) => {
  const pathname = usePathname();
  const cookieConsent = useCookieConsent();
  const hasResolvedCookieConsent = cookieConsent !== null;
  const isEditorialOutOfPageEligible =
    isOgabasseyAdTenant(merchantSlug) && isEditorialOutOfPageRoute(pathname);
  const hasUserInteracted = useDeferredActivation({
    activateOnIdle: false,
    activateOnInteraction: true,
    activateOnScroll: true,
    enabled: isEditorialOutOfPageEligible,
    timeoutMs: 0,
  });

  useEffect(() => {
    return observeGptPageLifecycle();
  }, []);

  useEffect(() => {
    setGoogleAdManagerPath(pathname);
  }, [pathname]);

  useEffect(() => {
    if (!isEditorialOutOfPageEligible || !hasUserInteracted) {
      return;
    }

    return mountDeferredEditorialAds({
      includeAnchor: false,
      includeInterstitial: true,
    });
  }, [hasUserInteracted, isEditorialOutOfPageEligible]);

  useEffect(() => {
    if (
      !isEditorialOutOfPageEligible ||
      !hasUserInteracted ||
      !hasResolvedCookieConsent
    ) {
      return;
    }

    let cleanupAnchor: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      cleanupAnchor = mountDeferredEditorialAds({
        includeAnchor: true,
        includeInterstitial: false,
      });
    }, COOKIE_CONSENT_CLOSE_SETTLE_MS);

    return () => {
      window.clearTimeout(timer);
      cleanupAnchor?.();
    };
  }, [
    hasResolvedCookieConsent,
    hasUserInteracted,
    isEditorialOutOfPageEligible,
  ]);

  return null;
};
