import type { MerchantWithAnalytics } from './analytics-pixel-provider';
import { GoogleAnalytics } from './google-analytics';
import { StorefrontPixels } from './storefront-pixels';

export default function StorefrontMeasurement({
  settings,
}: {
  settings: MerchantWithAnalytics;
}) {
  return (
    <>
      {settings.google_analytics_id ? (
        <GoogleAnalytics measurementId={settings.google_analytics_id} />
      ) : null}
      <StorefrontPixels settings={settings} />
    </>
  );
}
