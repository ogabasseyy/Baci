'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { useDeferredActivation } from './deferred-shell-feature';
import { setGoogleAdManagerPath } from './google-ad-bootstrap';
import { isEditorialOutOfPageRoute } from './is-editorial-out-of-page-route';
import { isOgabasseyAdTenant } from './is-ogabassey-ad-tenant';
import { mountEditorialOutOfPageAds } from './mount-editorial-out-of-page-ads';

interface GoogleAdManagerProps {
  merchantSlug?: string | null;
}

export const GoogleAdManager = ({ merchantSlug }: GoogleAdManagerProps) => {
  const pathname = usePathname();
  const isEditorialOutOfPageEligible =
    isOgabasseyAdTenant(merchantSlug) && isEditorialOutOfPageRoute(pathname);
  const hasUserInteracted = useDeferredActivation({
    activateOnInteraction: true,
    activateOnScroll: true,
    enabled: isEditorialOutOfPageEligible,
    timeoutMs: 0,
  });

  useEffect(() => {
    setGoogleAdManagerPath(pathname);
  }, [pathname]);

  useEffect(() => {
    if (!isEditorialOutOfPageEligible || !hasUserInteracted) {
      return;
    }

    return mountEditorialOutOfPageAds();
  }, [hasUserInteracted, isEditorialOutOfPageEligible]);

  return null;
};
