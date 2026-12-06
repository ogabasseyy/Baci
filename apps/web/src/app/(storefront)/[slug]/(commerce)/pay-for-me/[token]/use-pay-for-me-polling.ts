'use client';

import { useEffect } from 'react';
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
  useEffect(() => {
    if (data.is_paid || data.is_cancelled || data.is_expired) return;
    const shouldPoll =
      verifyingStatus === 'verifying' ||
      Boolean(activeDva) ||
      Boolean(activeCrypto);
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
            onVerificationFailed(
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
            onRefresh(next);
          }
        }
      } catch {
        // Retry on next interval.
      }
    }

    void poll();
    const timer = setInterval(() => void poll(), 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [
    activeCrypto,
    activeDva,
    data.is_cancelled,
    data.is_expired,
    data.is_paid,
    data.merchant.slug,
    data.token,
    initialReference,
    onRefresh,
    onVerificationFailed,
    verifyingStatus,
  ]);
}
