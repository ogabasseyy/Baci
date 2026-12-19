'use client';

import { usePathname } from 'next/navigation';
import { PopupSystem } from './components/PopupSystem';
import { SnowEffect } from './components/SnowEffect';
import { isOgabasseyPurchasePath } from './is-ogabassey-purchase-path';
import { shouldHideOgabasseyNavigation } from './storefront-layout-utils';

interface StorefrontDeferredOverlayChromeProps {
  /** Forwarded when user engagement activated the outer overlay gate. */
  initialEngaged?: boolean;
}

export function StorefrontDeferredOverlayChrome({
  initialEngaged = false,
}: StorefrontDeferredOverlayChromeProps) {
  const pathname = usePathname();
  if (shouldHideOgabasseyNavigation(pathname) || isOgabasseyPurchasePath(pathname)) {
    return null;
  }

  return (
    <>
      <PopupSystem initialEngaged={initialEngaged} />
      {/* December-only (Santa theme); renders nothing otherwise. */}
      <SnowEffect />
    </>
  );
}
