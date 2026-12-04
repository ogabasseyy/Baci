'use client';

import { usePathname } from 'next/navigation';
import { useLayoutEffect } from 'react';
import { socialPixelContext } from '@/lib/analytics/social-pixel-context';
import { getStoredConsent } from '@/lib/consent-mode';
import { isMarketingAllowed } from '@/lib/marketing-consent';
import { DeferredSocialPixelScript } from './deferred-social-pixel-script';
import { useConsentSnapshot } from './use-consent-snapshot';
import { useDeferredMarketingPixelLoad } from './use-deferred-marketing-pixel-load';

interface TikTokPixelProps {
  pixelId: string;
}

function getMarketingConsentSnapshot(): boolean {
  return getStoredConsent()?.marketing === true;
}

/**
 * TikTok Pixel Component with Consent Mode Support
 *
 * @see https://business-api.tiktok.com/portal/docs?id=1739585696931842
 */
export function TikTokPixel({ pixelId }: TikTokPixelProps) {
  const pathname = usePathname();
  const validPixelId = /^[A-Za-z0-9]{1,64}$/.test(pixelId);
  const isAllowed = useConsentSnapshot(getMarketingConsentSnapshot);
  const shouldLoadScript = useDeferredMarketingPixelLoad({
    enabled: validPixelId && isAllowed,
    pathname,
  });

  useLayoutEffect(() => {
    if (!validPixelId || !isAllowed) return;
    const release = socialPixelContext.activate('tiktok', pixelId);
    return () => {
      window.ttq?.instance?.(pixelId).revokeConsent?.();
      release();
    };
  }, [pixelId, validPixelId, isAllowed]);

  function notifyPixelReady() {
    if (
      !isMarketingAllowed() ||
      socialPixelContext.get('tiktok')?.id !== pixelId
    )
      return;
    window.ttq?.instance?.(pixelId).grantConsent?.();
    socialPixelContext.markReady('tiktok', pixelId);
    window.dispatchEvent(new Event('baci-tiktok-ready'));
  }

  if (!validPixelId || !isAllowed || !shouldLoadScript) {
    return null;
  }

  return (
    <DeferredSocialPixelScript
      pixelId={pixelId}
      vendor="tiktok"
      onReady={notifyPixelReady}
    />
  );
}
