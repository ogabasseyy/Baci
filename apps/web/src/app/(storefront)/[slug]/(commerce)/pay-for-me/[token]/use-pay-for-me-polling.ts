'use client';

import { useEffect, useRef } from 'react';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import type {
  ActiveCryptoState,
  ActiveDvaState,
} from './PayForMeTransferDetails';

export function usePayForMePolling({
  data,
  initialReference,
  verifyingStatus,
  activeDva,
  activeCrypto,
  onRefresh,
  onVerificationFailed,
}: {
  data: PayForMeRequestPayload;
  initialReference: string | null;
  verifyingStatus: 'idle' | 'verifying' | 'failed';
  activeDva: ActiveDvaState | null;
  activeCrypto: ActiveCryptoState | null;
  onRefresh: (next: PayForMeRequestPayload) => void;
  onVerificationFailed: (message: string) => void;
}) {
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const onVerificationFailedRef = useRef(onVerificationFailed);
  onVerificationFailedRef.current = onVerificationFailed;

  const hasActiveDva = Boolean(activeDva);
  const hasActiveCrypto = Boolean(activeCrypto);

  useEffect(() => {
    if (data.is_paid || data.is_cancelled || data.is_expired) return;
    const shouldPoll =
      verifyingStatus === 'verifying' || hasActiveDva || hasActiveCrypto;
    if (!shouldPoll) return;

    let cancelled = false;
    let attempts = 0;

    async function poll() {
      if (cancelled || attempts >= 24) return;
      attempts++;
      try {
        if (initialReference && verifyingStatus === 'verifying') {
          const verifyRes = await fetch(
            `/api/storefront/pay-for-me/${encodeURIComponent(data.token)}/verify?reference=${encodeURIComponent(initialReference)}`
          );
          const verifyJson = (await verifyRes.json().catch(() => null)) as {
            status?: string;
          } | null;
          if (!cancelled && verifyJson?.status === 'failed') {
            onVerificationFailedRef.current(
              'That payment did not go through. You can try again below.'
            );
            return;
          }
        }
        const refreshRes = await fetch(
          `/api/storefront/pay-for-me/${encodeURIComponent(data.token)}?merchant_slug=${encodeURIComponent(data.merchant.slug)}`
        );
        if (refreshRes.ok && !cancelled) {
          const next = (await refreshRes
            .json()
            .catch(() => null)) as PayForMeRequestPayload | null;
          if (next && typeof next.currency === 'string' && next.capabilities) {
            onRefreshRef.current(next);
          }
        }
      } catch {
        // Retry on next interval.
      }
    }

    if (verifyingStatus === 'verifying') {
      void poll();
    }
    const timer = setInterval(() => void poll(), 5000);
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
    verifyingStatus,
  ]);
}
