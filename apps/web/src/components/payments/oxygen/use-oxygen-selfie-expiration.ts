'use client';
import {
  getOxygenServerClockOffset,
  subscribeOxygenServerClock,
} from '@baci/shared/oxygen';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { selfieLinkExpiration } from './selfie-link-expired';
/** Keeps the pre-camera fallback aware of expiry; hosted recovery owns an open camera. */
export function useOxygenSelfieExpiration(
  url: string | undefined,
  active: boolean,
  required: boolean
) {
  const clockOffset = useSyncExternalStore(
    subscribeOxygenServerClock,
    getOxygenServerClockOffset,
    getOxygenServerClockOffset
  );
  const [lastUsableSelfie, setLastUsableSelfie] = useState<string | null>(null);
  const [tick, setTick] = useState(() => ({
    localNow: 0,
    offset: clockOffset,
  }));
  const expiration = url ? selfieLinkExpiration(url) : null;
  const effectiveLocalNow =
    tick.offset === clockOffset
      ? Math.max(Date.now(), tick.localNow)
      : Date.now();
  const currentNow = effectiveLocalNow + clockOffset;
  const expiredSelfie = Boolean(
    url && expiration !== null && expiration <= currentNow
  );
  useEffect(() => {
    if (url && !expiredSelfie) setLastUsableSelfie(url);
  }, [url, expiredSelfie]);
  useEffect(() => {
    if (!active || !required || !url || expiredSelfie) return;
    if (expiration === null) return;
    const referenceLocalNow =
      tick.offset === clockOffset
        ? Math.max(Date.now(), tick.localNow)
        : Date.now();
    const referenceNow = referenceLocalNow + clockOffset;
    const timer = window.setTimeout(
      () =>
        setTick({
          localNow: Date.now(),
          offset: getOxygenServerClockOffset(),
        }),
      Math.min(Math.max(expiration - referenceNow, 1), 2147483647)
    );
    return () => window.clearTimeout(timer);
  }, [url, active, required, expiredSelfie, expiration, tick, clockOffset]);
  return {
    expiredSelfie,
    lastUsableSelfie: url && !expiredSelfie ? url : lastUsableSelfie,
  };
}
