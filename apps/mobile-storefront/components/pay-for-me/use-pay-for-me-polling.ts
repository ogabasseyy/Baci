import { useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import {
  fetchMobilePayForMeRequest,
  type MobilePayForMeRequest,
  verifyMobilePayForMePayment,
} from './pay-for-me-api';

const MAX_POLL_ATTEMPTS = 24;
const POLL_INTERVAL_MS = 5000;
const MAX_TIMEOUT_MS = 2_147_483_647;

async function readPollingAccessToken(): Promise<string | null> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  } catch {
    return null;
  }
}

export function useMobilePayForMePolling(params: {
  token: string;
  merchantSlug: string;
  enabled: boolean;
  verifyingReference?: string | null;
  dvaExpiresAt?: string | null;
  pollCycle?: number;
  pollImmediately?: boolean;
  onUpdate: (next: MobilePayForMeRequest) => void;
  onVerificationFailed?: (message: string) => void;
  onVerificationTimeout?: (message: string) => void;
  onPollingPaused?: (paused: boolean) => void;
  onDvaExpired?: () => void;
}) {
  const {
    token,
    merchantSlug,
    enabled,
    verifyingReference,
    dvaExpiresAt = null,
    pollCycle = 0,
    pollImmediately = false,
    onUpdate,
    onVerificationFailed,
    onVerificationTimeout,
    onPollingPaused,
    onDvaExpired,
  } = params;
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const onVerificationFailedRef = useRef(onVerificationFailed);
  onVerificationFailedRef.current = onVerificationFailed;
  const onVerificationTimeoutRef = useRef(onVerificationTimeout);
  onVerificationTimeoutRef.current = onVerificationTimeout;
  const onPollingPausedRef = useRef(onPollingPaused);
  onPollingPausedRef.current = onPollingPaused;
  const onDvaExpiredRef = useRef(onDvaExpired);
  onDvaExpiredRef.current = onDvaExpired;

  useEffect(() => {
    if (!enabled) return;

    onPollingPausedRef.current?.(false);
    let cancelled = false;
    let attempts = 0;

    async function poll() {
      if (cancelled || attempts >= MAX_POLL_ATTEMPTS) return;
      attempts += 1;
      let settled = false;
      let verifyPending = false;
      try {
        if (verifyingReference) {
          const verified = await verifyMobilePayForMePayment(
            token,
            verifyingReference
          );
          if (!cancelled && verified.status === 'failed') {
            clearInterval(timer);
            const accessToken = await readPollingAccessToken();
            const refreshed = await fetchMobilePayForMeRequest(token, {
              merchantSlug,
              accessToken,
            }).catch(() => null);
            if (
              !cancelled &&
              refreshed &&
              typeof refreshed.currency === 'string'
            ) {
              onUpdateRef.current(refreshed);
            }
            if (!cancelled) {
              onVerificationFailedRef.current?.(
                'That payment did not go through. You can try again below.'
              );
            }
            return;
          }
          verifyPending = !(verified.success && verified.status === 'success');
        }
        const accessToken = await readPollingAccessToken();
        const next = await fetchMobilePayForMeRequest(token, {
          merchantSlug,
          accessToken,
        });
        if (!cancelled && next && typeof next.currency === 'string') {
          const effectiveNext =
            verifyPending && next.is_paid
              ? { ...next, is_paid: false, payment_status: 'pending' }
              : next;
          settled =
            effectiveNext.is_paid ||
            effectiveNext.is_cancelled ||
            (effectiveNext.is_expired &&
              !verifyingReference &&
              effectiveNext.payment_status !== 'bnpl_pending' &&
              !effectiveNext.virtual_account &&
              !effectiveNext.pending_crypto_payment);
          onUpdateRef.current(effectiveNext);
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
        } else if (!settled) {
          onPollingPausedRef.current?.(true);
        }
      }
    }

    const timer = setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS);
    if (pollImmediately || pollCycle > 0) {
      void poll();
    }

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    enabled,
    merchantSlug,
    pollCycle,
    pollImmediately,
    token,
    verifyingReference,
  ]);

  useEffect(() => {
    if (!enabled || !dvaExpiresAt) return;
    const expiryMs = Date.parse(dvaExpiresAt);
    if (!Number.isFinite(expiryMs)) return;
    const delayMs = Math.min(
      Math.max(0, expiryMs - Date.now()),
      MAX_TIMEOUT_MS
    );
    let cancelled = false;

    const timeoutId = setTimeout(async () => {
      if (cancelled) return;
      try {
        const accessToken = await readPollingAccessToken();
        const next = await fetchMobilePayForMeRequest(token, {
          merchantSlug,
          accessToken,
        });
        if (!cancelled && next && typeof next.currency === 'string') {
          onUpdateRef.current(next);
          if (!next.virtual_account) {
            onDvaExpiredRef.current?.();
          }
        }
      } catch {
        // Keep displaying the assigned account until the server confirms removal.
      }
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [dvaExpiresAt, enabled, merchantSlug, token]);
}
