'use client';

import { useEffect, useState } from 'react';
import { isConversionRoutePathname } from '@/lib/analytics/is-conversion-route-pathname';
import { scheduleMarketingPixelLoad } from '@/lib/analytics/schedule-marketing-pixel-load';

export interface UseDeferredMarketingPixelLoadOptions {
  enabled: boolean;
  pathname: string | null;
  idleDelayMs?: number;
  idleTimeoutMs?: number;
}

/**
 * Defers heavy third-party pixel script injection until user interaction or
 * post-load idle on browsing routes while loading immediately on checkout and
 * order-success conversion pages and latching once triggered.
 */
export function useDeferredMarketingPixelLoad({
  enabled,
  pathname,
  idleDelayMs,
  idleTimeoutMs,
}: UseDeferredMarketingPixelLoadOptions): boolean {
  const [triggered, setTriggered] = useState(false);
  const immediate = isConversionRoutePathname(pathname);

  // Latch immediate conversion-route loads during render so subsequent SPA
  // navigations back to browsing routes keep the already-mounted <Script>.
  if (enabled && immediate && !triggered) {
    setTriggered(true);
  }

  useEffect(() => {
    if (!enabled || immediate || triggered) {
      return;
    }

    return scheduleMarketingPixelLoad(
      () => {
        setTriggered(true);
      },
      { idleDelayMs, idleTimeoutMs }
    );
  }, [enabled, idleDelayMs, idleTimeoutMs, immediate, triggered]);

  return enabled && (immediate || triggered);
}
