'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  isConversionRoutePathname,
  scheduleMarketingPixelLoad,
} from '@/lib/analytics/schedule-marketing-pixel-load';

const CONSENT_STORAGE_KEY = 'baci-cookie-consent';
const getDeniedConsentSnapshot = () => false;

function subscribeToConsentUpdates(onChange: () => void): () => void {
  const handleStorage = (event: Event) => {
    if (
      !('key' in event) ||
      event.key === null ||
      event.key === CONSENT_STORAGE_KEY
    ) {
      onChange();
    }
  };
  window.addEventListener('storage', handleStorage);
  window.addEventListener('cookie-consent-updated', onChange);
  return () => {
    window.removeEventListener('storage', handleStorage);
    window.removeEventListener('cookie-consent-updated', onChange);
  };
}

/**
 * Subscribes a pixel component to consent updates across same-tab custom events
 * and cross-tab storage writes while staying denied during SSR hydration.
 */
export function useConsentSnapshot(getSnapshot: () => boolean): boolean {
  return useSyncExternalStore(
    subscribeToConsentUpdates,
    getSnapshot,
    getDeniedConsentSnapshot
  );
}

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
