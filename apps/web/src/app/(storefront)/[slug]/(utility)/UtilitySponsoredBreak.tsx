import { DeferredAdUnit } from '@/components/storefront/ogabassey/components/deferred-ad-unit';
import { isOgabasseyAdTenant } from '@/components/storefront/ogabassey/components/is-ogabassey-ad-tenant';
import type { AdPlacementKey } from '@/components/storefront/ogabassey/config/ads';

interface UtilitySponsoredBreakProps {
  className?: string;
  merchantSlug?: string | null;
  placementKey?: Extract<AdPlacementKey, 'BLOG_SIDEBAR' | 'PRODUCT_GRID_MPU'>;
  slotInstance: string;
}

/**
 * Renders an interaction/scroll-gated `300x250` sponsored break on OgaBassey
 * utility pages (`/imei-check`, `/swap`, `/repairs`). Reclaims 16px mobile
 * horizontal padding via `-mx-4 sm:mx-0` and hides below `300px` so `300x250`
 * creatives fit unclipped from 320px through desktop. Non-OgaBassey tenants
 * render nothing.
 */
export function UtilitySponsoredBreak({
  className = '',
  merchantSlug,
  placementKey = 'PRODUCT_GRID_MPU',
  slotInstance,
}: UtilitySponsoredBreakProps) {
  if (!isOgabasseyAdTenant(merchantSlug)) {
    return null;
  }

  return (
    <div
      className={`-mx-4 hidden justify-center min-[300px]:flex sm:mx-0 ${className}`.trim()}
    >
      <DeferredAdUnit
        activateOnInteraction
        activateOnScroll
        placementKey={placementKey}
        slotInstance={slotInstance}
        timeoutMs={0}
      />
    </div>
  );
}
