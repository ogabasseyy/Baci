import { useEffect, useRef } from 'react';
import {
  fetchMobilePayForMeRequest,
  type MobilePayForMeRequest,
  verifyMobilePayForMePayment,
} from './pay-for-me-api';

const MAX_POLL_ATTEMPTS = 24;
const POLL_INTERVAL_MS = 5000;

export function useMobilePayForMePolling(params: {
  token: string;
  merchantSlug: string;
  enabled: boolean;
  verifyingReference?: string | null;
  onUpdate: (next: MobilePayForMeRequest) => void;
  onVerificationFailed?: (message: string) => void;
  onVerificationTimeout?: (message: string) => void;
}) {
  const {
    token,
    merchantSlug,
    enabled,
    verifyingReference,
    onUpdate,
    onVerificationFailed,
    onVerificationTimeout,
  } = params;
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const onVerificationFailedRef = useRef(onVerificationFailed);
  onVerificationFailedRef.current = onVerificationFailed;
  const onVerificationTimeoutRef = useRef(onVerificationTimeout);
  onVerificationTimeoutRef.current = onVerificationTimeout;

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let attempts = 0;

    async function poll() {
      if (cancelled || attempts >= MAX_POLL_ATTEMPTS) return;
      attempts += 1;
      let settled = false;
      try {
        if (verifyingReference) {
          const verified = await verifyMobilePayForMePayment(
            token,
            verifyingReference
          );
          if (!cancelled && verified.status === 'failed') {
            clearInterval(timer);
            onVerificationFailedRef.current?.(
              'That payment did not go through. You can try again below.'
            );
            return;
          }
        }
        const next = await fetchMobilePayForMeRequest(token, { merchantSlug });
        if (!cancelled && next && typeof next.currency === 'string') {
          settled = next.is_paid || next.is_cancelled || next.is_expired;
          onUpdateRef.current(next);
        }
      } catch {
        // Retry on next interval.
      }
      if (!cancelled && attempts >= MAX_POLL_ATTEMPTS) {
        clearInterval(timer);
        if (verifyingReference && !settled) {
          onVerificationTimeoutRef.current?.(
            'Payment confirmation is taking longer than expected. Pull to refresh or check your bank/card before trying again.'
          );
        }
      }
    }

    const timer = setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled, merchantSlug, token, verifyingReference]);
}
