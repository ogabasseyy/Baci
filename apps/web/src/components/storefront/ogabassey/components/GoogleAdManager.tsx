'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { useCookieConsent } from '@/components/storefront/use-cookie-consent';
import { useDeferredActivation } from './deferred-shell-feature';
import { setGoogleAdManagerPath } from './google-ad-bootstrap';
import { observeGptPageLifecycle } from './gpt-page-lifecycle';
import { isEditorialOutOfPageRoute } from './is-editorial-out-of-page-route';
import { isOgabasseyAdTenant } from './is-ogabassey-ad-tenant';
import { mountEditorialOutOfPageAds } from './mount-editorial-out-of-page-ads';

// Matches `useCookieConsentController`'s 200ms close animation + 50ms buffer so
// the bottom anchor never overlaps a closing consent dialog.
const COOKIE_CONSENT_CLOSE_SETTLE_MS = 250;

interface GoogleAdManagerProps {
  merchantSlug?: string | null;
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

    return mountEditorialOutOfPageAds({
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
      cleanupAnchor = mountEditorialOutOfPageAds({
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
