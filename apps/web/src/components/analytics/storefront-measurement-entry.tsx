'use client';

import { lazy, Suspense } from 'react';
import type { MerchantWithAnalytics } from './analytics-pixel-provider';

const Measurement = lazy(() => import('./storefront-measurement'));

// Begin loading on hydration, including on conversion pages. The pixel
// owners still manage consent, event queues and vendor script timing.
export function StorefrontMeasurementEntry({
  settings,
}: {
  settings: MerchantWithAnalytics;
}) {
  if (
    !settings.google_analytics_id &&
    !settings.chatgpt_pixel_id &&
    !settings.facebook_pixel_id &&
    !settings.twitter_pixel_id &&
    !settings.tiktok_pixel_id &&
    !settings.snapchat_pixel_id
  )
    return null;

  return (
    <Suspense fallback={null}>
      <Measurement settings={settings} />
    </Suspense>
  );
}
