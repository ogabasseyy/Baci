import { useEffect, useRef } from 'react';
import {
  fetchMobilePayForMeRequest,
  type MobilePayForMeRequest,
} from './pay-for-me-api';

const MAX_POLL_ATTEMPTS = 24;
const POLL_INTERVAL_MS = 5000;

export function useMobilePayForMePolling(params: {
  token: string;
  merchantSlug: string;
  enabled: boolean;
  onUpdate: (next: MobilePayForMeRequest) => void;
}) {
  const { token, merchantSlug, enabled, onUpdate } = params;
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let attempts = 0;

    async function poll() {
      if (cancelled || attempts >= MAX_POLL_ATTEMPTS) return;
      attempts += 1;
      try {
        const next = await fetchMobilePayForMeRequest(token, { merchantSlug });
        if (!cancelled && next && typeof next.currency === 'string') {
          onUpdateRef.current(next);
        }
      } catch {
        // Retry on next interval.
      }
    }

    const timer = setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled, merchantSlug, token]);
}
