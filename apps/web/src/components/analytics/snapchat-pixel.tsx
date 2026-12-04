'use client';

import { usePathname } from 'next/navigation';
import { useLayoutEffect } from 'react';
import { socialPixelContext } from '@/lib/analytics/social-pixel-context';
import { getStoredConsent } from '@/lib/consent-mode';
import { isMarketingAllowed } from '@/lib/marketing-consent';
import { DeferredSocialPixelScript } from './deferred-social-pixel-script';
import { useConsentSnapshot } from './use-consent-snapshot';
import { useDeferredMarketingPixelLoad } from './use-deferred-marketing-pixel-load';

interface SnapchatPixelProps {
  pixelId: string;
}

function getMarketingConsentSnapshot(): boolean {
  return getStoredConsent()?.marketing === true;
}

/**
 * Snapchat Pixel Component with Consent Mode Support
 *
 * @see https://businesshelp.snapchat.com/s/article/snap-pixel-about
 */
export function SnapchatPixel({ pixelId }: SnapchatPixelProps) {
  const pathname = usePathname();
  const validPixelId =
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      pixelId
    );
  const isAllowed = useConsentSnapshot(getMarketingConsentSnapshot);
  const shouldLoadScript = useDeferredMarketingPixelLoad({
    enabled: validPixelId && isAllowed,
    pathname,
  });

  useLayoutEffect(() => {
    if (!validPixelId || !isAllowed) return;
    return socialPixelContext.activate('snapchat', pixelId);
  }, [pixelId, validPixelId, isAllowed]);

  function notifyPixelReady() {
    if (
      !isMarketingAllowed() ||
      socialPixelContext.get('snapchat')?.id !== pixelId
    )
      return;
    socialPixelContext.markReady('snapchat', pixelId);
    window.dispatchEvent(new Event('baci-snapchat-ready'));
  }

  if (!validPixelId || !isAllowed || !shouldLoadScript) {
    return null;
  }

  return (
    <DeferredSocialPixelScript
      pixelId={pixelId}
      vendor="snapchat"
      onReady={notifyPixelReady}
    />
  );
}
