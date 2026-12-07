'use client';

import { useEffect, useRef } from 'react';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import type {
  ActiveCryptoState,
  ActiveDvaState,
} from './PayForMeTransferDetails';

const MAX_TIMEOUT_MS = 2_147_483_647;

export function usePayForMePolling({
  data,
  initialReference,
  verifyingStatus,
  activeDva,
  activeCrypto,
  pollCycle = 0,
  onRefresh,
  onVerificationFailed,
  onVerificationTimeout,
  onPollingPaused,
  onDvaExpired,
}: {
  data: PayForMeRequestPayload;
  initialReference: string | null;
  verifyingStatus: 'idle' | 'verifying' | 'failed';
  activeDva: ActiveDvaState | null;
  activeCrypto: ActiveCryptoState | null;
  pollCycle?: number;
  onRefresh: (next: PayForMeRequestPayload) => void;
  onVerificationFailed: (message: string) => void;
  onVerificationTimeout?: (message: string) => void;
  onPollingPaused?: (paused: boolean) => void;
  onDvaExpired?: () => void;
}) {
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const onVerificationFailedRef = useRef(onVerificationFailed);
  onVerificationFailedRef.current = onVerificationFailed;
  const onVerificationTimeoutRef = useRef(onVerificationTimeout);
  onVerificationTimeoutRef.current = onVerificationTimeout;
  const onPollingPausedRef = useRef(onPollingPaused);
  onPollingPausedRef.current = onPollingPaused;
  const onDvaExpiredRef = useRef(onDvaExpired);
  onDvaExpiredRef.current = onDvaExpired;

  const hasActiveDva = Boolean(activeDva);
  const hasActiveCrypto = Boolean(activeCrypto);
  const isBnplPending = data.payment_status === 'bnpl_pending';
  const dvaExpiresAt = activeDva?.expires_at ?? null;

  useEffect(() => {
    if (data.is_paid || data.is_cancelled || data.is_expired) return;
    const shouldPoll =
      verifyingStatus === 'verifying' ||
      hasActiveDva ||
      hasActiveCrypto ||
      isBnplPending;
    if (!shouldPoll) return;

    onPollingPausedRef.current?.(false);
    let cancelled = false;
    let attempts = 0;

    async function poll() {
      if (cancelled || attempts >= 24) return;
      attempts++;
      let settled = false;
      let verifyPending = false;
      try {
        if (initialReference && verifyingStatus === 'verifying') {
          const verifyRes = await fetch(
            `/api/storefront/pay-for-me/${encodeURIComponent(data.token)}/verify?reference=${encodeURIComponent(initialReference)}`
          );
          const verifyJson = (await verifyRes.json().catch(() => null)) as {
            success?: boolean;
            status?: string;
          } | null;
          if (!cancelled && verifyJson?.status === 'failed') {
            clearInterval(timer);
            onVerificationFailedRef.current(
              'That payment did not go through. You can try again below.'
            );
            return;
          }
          verifyPending = !(
            verifyRes.ok &&
            verifyJson?.success === true &&
            verifyJson?.status === 'success'
          );
        }
        const refreshRes = await fetch(
          `/api/storefront/pay-for-me/${encodeURIComponent(data.token)}?merchant_slug=${encodeURIComponent(data.merchant.slug)}`
        );
        if (refreshRes.ok && !cancelled) {
          const next = (await refreshRes
            .json()
            .catch(() => null)) as PayForMeRequestPayload | null;
          if (next && typeof next.currency === 'string' && next.capabilities) {
            const effectiveNext =
              verifyPending && next.is_paid
                ? { ...next, is_paid: false, payment_status: 'pending' }
                : next;
            settled =
              effectiveNext.is_paid ||
              effectiveNext.is_cancelled ||
              effectiveNext.is_expired;
            onRefreshRef.current(effectiveNext);
          }
        }
      } catch {
        // Retry on next interval.
      }
      if (!cancelled && attempts >= 24) {
        clearInterval(timer);
        if (verifyingStatus === 'verifying' && !settled) {
          onVerificationTimeoutRef.current?.(
            'Payment confirmation is taking longer than expected. Refresh this page or check your bank/card before trying again.'
          );
        } else if (
          !settled &&
          (hasActiveDva || hasActiveCrypto || isBnplPending)
        ) {
          onPollingPausedRef.current?.(true);
        }
      }
    }

    const timer = setInterval(() => void poll(), 5000);
    if (verifyingStatus === 'verifying' || pollCycle > 0) {
      void poll();
    }
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    data.is_cancelled,
    data.is_expired,
    data.is_paid,
    data.merchant.slug,
    data.token,
    hasActiveCrypto,
    hasActiveDva,
    initialReference,
    isBnplPending,
    pollCycle,
    verifyingStatus,
  ]);

  // Independently expire / refresh DVA instructions at expires_at even after
  // bounded 2-minute polling has paused.
  useEffect(() => {
    if (!dvaExpiresAt || data.is_paid || data.is_cancelled || data.is_expired) {
      return;
    }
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
        const res = await fetch(
          `/api/storefront/pay-for-me/${encodeURIComponent(data.token)}?merchant_slug=${encodeURIComponent(data.merchant.slug)}`
        );
        if (res.ok && !cancelled) {
          const next = (await res
            .json()
            .catch(() => null)) as PayForMeRequestPayload | null;
          if (next && typeof next.currency === 'string' && next.capabilities) {
            onRefreshRef.current(next);
            const nextExpiry = next.virtual_account?.expires_at
              ? Date.parse(next.virtual_account.expires_at)
              : Number.NaN;
            if (
              !next.virtual_account ||
              (Number.isFinite(nextExpiry) && nextExpiry <= Date.now())
            ) {
              onDvaExpiredRef.current?.();
            }
            return;
          }
        }
      } catch {
        // Fall through to clear expired instructions locally.
      }
      if (!cancelled) {
        onDvaExpiredRef.current?.();
      }
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [
    data.is_cancelled,
    data.is_expired,
    data.is_paid,
    data.merchant.slug,
    data.token,
    dvaExpiresAt,
  ]);
}
