'use client';
import { usePathname } from 'next/navigation';
import Script from 'next/script';
import { useEffect } from 'react';
import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import {
  initializeChatgptPixel,
  measureChatgptPage,
  setChatgptMeasurementConsent,
} from '@/lib/chatgpt-ads/pixel-client';
import {
  useConsentSnapshot,
  useDeferredMarketingPixelLoad,
} from './use-deferred-marketing-pixel-load';

export function ChatgptPixel({ pixelId }: { pixelId: string }) {
  const allowed = useConsentSnapshot(isAnalyticsAllowed);
  const pathname = usePathname();
  const shouldLoadScript = useDeferredMarketingPixelLoad({
    enabled: allowed,
    pathname,
  });
  useEffect(() => {
    initializeChatgptPixel(pixelId, isAnalyticsAllowed());
  }, [pixelId]);
  useEffect(() => {
    // The hydration snapshot is denied even when browser consent is saved.
    // Only the current browser choice may withdraw SDK consent and its cookies.
    if (allowed === isAnalyticsAllowed()) {
      setChatgptMeasurementConsent(allowed);
    }
  }, [allowed]);
  useEffect(() => {
    if (allowed && pathname) measureChatgptPage(pixelId);
  }, [pixelId, allowed, pathname]);
  return allowed && shouldLoadScript ? (
    <Script
      id="chatgpt-measurement-sdk"
      src="https://bzrcdn.openai.com/sdk/oaiq.min.js"
      strategy="afterInteractive"
    />
  ) : null;
}
