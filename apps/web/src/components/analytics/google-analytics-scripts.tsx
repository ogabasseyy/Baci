'use client';

import { usePathname } from 'next/navigation';
import Script from 'next/script';
import { TRACKING_URL_INLINE_SANITIZER } from '@/lib/privacy/tracking-url-inline-sanitizer';
import { useDeferredMarketingPixelLoad } from './use-deferred-marketing-pixel-load';

interface GoogleAnalyticsScriptsProps {
  measurementId: string;
}

/**
 * Isolates GA4 pathname tracking and deferred script injection inside a
 * Suspense boundary so consent initialization remains immediate and PPR-safe.
 */
export function GoogleAnalyticsScripts({
  measurementId,
}: GoogleAnalyticsScriptsProps) {
  const pathname = usePathname();
  const shouldLoadScripts = useDeferredMarketingPixelLoad({
    enabled: true,
    pathname,
  });

  if (!shouldLoadScripts) {
    return null;
  }

  return (
    <>
      {/* Load gtag.js AFTER consent mode is initialized */}
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${measurementId}`}
        strategy="afterInteractive"
      />
      <Script id="google-analytics" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          ${TRACKING_URL_INLINE_SANITIZER}
          gtag('js', new Date());

          // Configure GA4 with enhanced measurement. The page address and
          // referrer are sent without order tokens or shopper details.
          gtag('config', ${JSON.stringify(measurementId)}, {
            page_location: baciSanitizeUrl(window.location.href),
            page_referrer: baciSanitizeUrl(document.referrer) || undefined,
            page_title: document.title,
            // Enable URL passthrough for better attribution without cookies
            url_passthrough: true,
            // Enable ads data redaction when consent is denied
            ads_data_redaction: true,
            // Send page views automatically
            send_page_view: true
          });
        `}
      </Script>
    </>
  );
}
