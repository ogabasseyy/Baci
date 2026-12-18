'use client';

import { usePathname } from 'next/navigation';
import Script from 'next/script';
import { useLayoutEffect } from 'react';
import {
  activateFacebookPixel,
  facebookPixelReady,
  validFacebookPixelId,
} from '@/lib/analytics/facebook-pixel-client';
import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import { useConsentSnapshot } from './use-consent-snapshot';
import { useDeferredMarketingPixelLoad } from './use-deferred-marketing-pixel-load';

interface FacebookPixelProps {
  pixelId: string;
}

export function FacebookPixel({ pixelId }: FacebookPixelProps) {
  const pathname = usePathname();
  const isAllowed = useConsentSnapshot(isAnalyticsAllowed);
  const validId = validFacebookPixelId(pixelId);
  const shouldLoadScript = useDeferredMarketingPixelLoad({
    enabled: validId && isAllowed,
    pathname,
  });

  useLayoutEffect(() => {
    if (!isAllowed || !pathname) return;
    return activateFacebookPixel(pixelId);
  }, [pixelId, isAllowed, pathname]);

  if (!validId || !isAllowed || !shouldLoadScript) return null;
  return (
    <Script
      id="facebook-pixel-sdk"
      src="https://connect.facebook.net/en_US/fbevents.js"
      onReady={facebookPixelReady}
      strategy="afterInteractive"
    />
  );
}
