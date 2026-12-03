'use client';

import { useEffect, useState } from 'react';

interface AdmissionInput {
  customerId: string | null | undefined;
  merchantId: string | null | undefined;
  revision: number;
  authenticated: boolean;
  loading?: boolean;
}

/** A fail-closed display hint, tied to both the merchant and auth revision. */
export function useOxygenStorefrontAvailability(input: AdmissionInput): boolean {
  const { customerId, merchantId, revision, authenticated, loading = false } = input;
  const active = authenticated || loading;
  const deferInitialSessionLookup = loading && !customerId;
  const key = merchantId
    ? `${active && customerId ? customerId : 'guest'}:${merchantId}`
    : null;
  const [result, setResult] = useState<{ key: string; available: boolean } | null>(null);
  useEffect(() => {
    if (!key || !merchantId || deferInitialSessionLookup) return;
    const controller = new AbortController();
    void fetch(`/api/payments/oxygen/storefront-availability?merchantId=${encodeURIComponent(merchantId)}`, {
      cache: 'no-store', signal: controller.signal,
    }).then(async (response) => response.ok && (await response.json()).available === true)
      .catch(() => false)
      .then((available) => {
        if (!controller.signal.aborted) setResult({ key, available });
      });
    return () => controller.abort();
  }, [deferInitialSessionLookup, key, merchantId, revision]);
  return key !== null && result?.key === key && result.available;
}
