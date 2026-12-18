'use client';

import type { RefObject } from 'react';
import { useEffect, useRef } from 'react';
import type { AdPlacement } from '../config/ads';

const DEFAULT_MIN_REFRESH_INTERVAL_MS = 30_000;

interface UseGptSlotRefreshOptions {
  config: AdPlacement | undefined;
  isActive: boolean;
  minIntervalMs?: number;
  refreshKey?: string | number;
  slotRef: RefObject<googletag.Slot | null>;
}

/**
 * Triggers a Google AdSense / GAM policy-compliant slot refresh strictly when
 * a user-initiated state key (`refreshKey`, e.g. pagination page, filter state,
 * or category tab) changes, throttled by `minIntervalMs` (default 30s) while the
 * document is visible so rapid filter clicks never spam unfilled ad requests.
 */
export function useGptSlotRefresh({
  config,
  isActive,
  minIntervalMs = DEFAULT_MIN_REFRESH_INTERVAL_MS,
  refreshKey,
  slotRef,
}: UseGptSlotRefreshOptions) {
  const previousRefreshKeyRef = useRef<string | number | undefined>(refreshKey);
  const lastRefreshTimestampRef = useRef<number>(0);

  useEffect(() => {
    const previousKey = previousRefreshKeyRef.current;
    previousRefreshKeyRef.current = refreshKey;

    if (
      refreshKey === undefined ||
      previousKey === undefined ||
      previousKey === refreshKey
    ) {
      return;
    }

    if (
      !config ||
      !isActive ||
      !slotRef.current ||
      !window.googletag?.pubads ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    ) {
      return;
    }

    const now = Date.now();
    if (
      lastRefreshTimestampRef.current > 0 &&
      now - lastRefreshTimestampRef.current < minIntervalMs
    ) {
      return;
    }

    const slot = slotRef.current;
    lastRefreshTimestampRef.current = now;
    window.googletag.cmd.push(() => {
      window.googletag.pubads().refresh([slot]);
    });
  }, [config, isActive, minIntervalMs, refreshKey, slotRef]);
}
