'use client';

import { useEffect, useRef } from 'react';
import { fetchWithCsrf } from '@/lib/api-client';
import type { PayForMeRequestPayload } from '@/lib/payments/pay-for-me-request';
import type {
  ActiveCryptoState,
  ActiveDvaState,
} from './PayForMeTransferDetails';

const MAX_TIMEOUT_MS = 2_147_483_647;

export async function fetchPayForMeStatus(
  token: string,
  merchantSlug: string
): Promise<PayForMeRequestPayload | null> {
  const res = await fetch(
    `/api/storefront/pay-for-me/${encodeURIComponent(token)}?merchant_slug=${encodeURIComponent(merchantSlug)}`
  );
  if (!res.ok) return null;
  const next = (await res
    .json()
    .catch(() => null)) as PayForMeRequestPayload | null;
  return next && typeof next.currency === 'string' && next.capabilities
    ? next
    : null;
}

export async function claimPayForMeOxygenRequest(
  token: string,
  merchantSlug: string
): Promise<{ authRequired: true } | { authRequired: false; orderId: string }> {
  const res = await fetchWithCsrf(
    `/api/storefront/pay-for-me/${encodeURIComponent(token)}/oxygen/claim`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ merchant_slug: merchantSlug }),
    }
  );
  const json = (await res.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const orderId = typeof json?.orderId === 'string' ? json.orderId : null;
  const code = typeof json?.code === 'string' ? json.code : null;
  const errText = typeof json?.error === 'string' ? json.error : null;

  if (res.status === 401 || code === 'AUTH_REQUIRED') {
    return { authRequired: true };
  }
  if (!res.ok || !orderId) {
    throw new Error(errText || 'Could not start Oxygen financing.');
  }
  return { authRequired: false, orderId };
}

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
    const verifyingReturn = Boolean(
      initialReference && verifyingStatus === 'verifying'
    );
    const keepPollingAfterExpiry =
      verifyingReturn || isBnplPending || hasActiveDva || hasActiveCrypto;
    if (data.is_paid || data.is_cancelled) return;
    if (data.is_expired && !keepPollingAfterExpiry) return;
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
            const refreshed = await fetchPayForMeStatus(
              data.token,
              data.merchant.slug
            ).catch(() => null);
            if (!cancelled && refreshed) {
              onRefreshRef.current(refreshed);
            }
            if (!cancelled) {
              onVerificationFailedRef.current(
                'That payment did not go through. You can try again below.'
              );
            }
            return;
          }
          verifyPending = !(
            verifyRes.ok &&
            verifyJson?.success === true &&
            verifyJson?.status === 'success'
          );
        }
        const next = await fetchPayForMeStatus(data.token, data.merchant.slug);
        if (next && !cancelled) {
          const effectiveNext =
            verifyPending && next.is_paid
              ? { ...next, is_paid: false, payment_status: 'pending' }
              : next;
          settled =
            effectiveNext.is_paid ||
            effectiveNext.is_cancelled ||
            (effectiveNext.is_expired &&
              !verifyingReturn &&
              effectiveNext.payment_status !== 'bnpl_pending' &&
              !effectiveNext.virtual_account &&
              !effectiveNext.pending_crypto_payment);
          onRefreshRef.current(effectiveNext);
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
  // bounded 2-minute polling has paused or the share link itself has expired.
  useEffect(() => {
    if (!dvaExpiresAt || data.is_paid || data.is_cancelled) {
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
        const next = await fetchPayForMeStatus(data.token, data.merchant.slug);
        if (next && !cancelled) {
          onRefreshRef.current(next);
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
  }, [
    data.is_cancelled,
    data.is_paid,
    data.merchant.slug,
    data.token,
    dvaExpiresAt,
  ]);
}
