'use client';
import { usePathname } from 'next/navigation';
import Script from 'next/script';
import { useEffect, useLayoutEffect } from 'react';
import { socialPixelContext } from '@/lib/analytics/social-pixel-context';
import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import {
  initializeChatgptPixel,
  isValidChatgptPixelId,
  measureChatgptPage,
  setChatgptMeasurementConsent,
} from '@/lib/chatgpt-ads/pixel-client';
import { useConsentSnapshot } from './use-consent-snapshot';
import { useDeferredMarketingPixelLoad } from './use-deferred-marketing-pixel-load';

export function ChatgptPixel({ pixelId }: { pixelId: string }) {
  const allowed = useConsentSnapshot(isAnalyticsAllowed);
  const validPixelId = isValidChatgptPixelId(pixelId);
  const pathname = usePathname();
  const shouldLoadScript = useDeferredMarketingPixelLoad({
    enabled: validPixelId && allowed,
    pathname,
  });
  useLayoutEffect(() => {
    if (validPixelId) {
      initializeChatgptPixel(pixelId, isAnalyticsAllowed());
      return socialPixelContext.activate('chatgpt', pixelId);
    }
  }, [pixelId, validPixelId]);
  useEffect(() => {
    // The hydration snapshot is denied even when browser consent is saved.
    // Only the current browser choice may withdraw SDK consent and its cookies.
    if (validPixelId && allowed === isAnalyticsAllowed()) {
      setChatgptMeasurementConsent(allowed);
    }
  }, [allowed, validPixelId]);
  useEffect(() => {
    if (validPixelId && allowed && pathname) measureChatgptPage(pixelId);
  }, [pixelId, validPixelId, allowed, pathname]);
  return validPixelId && allowed && shouldLoadScript ? (
    <Script
      id="chatgpt-measurement-sdk"
      src="https://bzrcdn.openai.com/sdk/oaiq.min.js"
      strategy="afterInteractive"
    />
  ) : null;
}
