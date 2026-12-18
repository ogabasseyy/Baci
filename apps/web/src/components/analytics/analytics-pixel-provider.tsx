'use client';

import { normalizeAnalyticsId } from './analytics-id';
import { GoogleAnalytics } from './google-analytics';
import { useIsStorefrontShellAnalyticsOwned } from './storefront-shell-analytics-context';

export interface MerchantWithAnalytics {
  chatgptMerchantId?: string;
  chatgpt_pixel_id?: string | null;
  google_analytics_id?: string | null;
  facebook_pixel_id?: string | null;
  tiktok_pixel_id?: string | null;
  snapchat_pixel_id?: string | null;
  twitter_pixel_id?: string | null;
  twitter_event_ids?: import('@/schemas/x-ads-settings').XEventIds;
}

interface AnalyticsPixelProviderProps {
  merchant?: MerchantWithAnalytics | null;
}

export function AnalyticsPixelProvider({
  merchant,
}: AnalyticsPixelProviderProps) {
  const isShellOwned = useIsStorefrontShellAnalyticsOwned();
  const gaId = normalizeAnalyticsId(merchant?.google_analytics_id);

  // When inside the `[slug]` persistent storefront shell, `StorefrontBridgeHeadEffects`
  // / `StorefrontShellFrame` already owns GA4 across all routes (including `/blog`).
  // Standalone routes outside `[slug]` (such as `(storefront)/ogabassey`) render here.
  if (isShellOwned) {
    return null;
  }

  return <>{gaId ? <GoogleAnalytics measurementId={gaId} /> : null}</>;
}
