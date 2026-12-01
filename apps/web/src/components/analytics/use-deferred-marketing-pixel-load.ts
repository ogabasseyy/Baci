'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  isConversionRoutePathname,
  scheduleMarketingPixelLoad,
} from '@/lib/analytics/schedule-marketing-pixel-load';

const CONSENT_STORAGE_KEY = 'baci-cookie-consent';
const PATHNAME_CHANGE_EVENT = 'baci:pathname-change';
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

function subscribeToWindowPathname(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange);
  window.addEventListener(PATHNAME_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(PATHNAME_CHANGE_EVENT, onChange);
  };
}

function getWindowPathnameSnapshot(): string | null {
  return typeof window !== 'undefined' ? window.location.pathname : null;
}

function getWindowPathnameServerSnapshot(): string | null {
  return null;
}

export interface UseDeferredMarketingPixelLoadOptions {
  enabled: boolean;
  pathname?: string | null;
  idleDelayMs?: number;
  idleTimeoutMs?: number;
}

/**
 * Defers heavy third-party pixel script injection until user interaction or
 * post-load idle on browsing routes while loading immediately on checkout and
 * order-success conversion pages.
 */
export function useDeferredMarketingPixelLoad({
  enabled,
  pathname,
  idleDelayMs,
  idleTimeoutMs,
}: UseDeferredMarketingPixelLoadOptions): boolean {
  const [triggered, setTriggered] = useState(false);
  const windowPathname = useSyncExternalStore(
    subscribeToWindowPathname,
    getWindowPathnameSnapshot,
    getWindowPathnameServerSnapshot
  );
  const resolvedPathname = pathname ?? windowPathname;
  const immediate = isConversionRoutePathname(resolvedPathname);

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
