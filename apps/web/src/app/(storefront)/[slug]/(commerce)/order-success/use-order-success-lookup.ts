'use client';

import { useEffect, useState } from 'react';
import {
  fetchStorefrontOrderData,
  type StorefrontOrderData as OrderData,
} from './fetch-storefront-order';

// Default to 5 days for delivery logic if not available
const DELIVERY_ESTIMATE_MS = 5 * 24 * 60 * 60 * 1000;

interface UseOrderSuccessLookupOptions {
  isReady: boolean;
  lookupEmail: string | null;
  merchantSlug: string | undefined;
  orderId: string | null;
  orderToken: string | null;
}

export function useOrderSuccessLookup({
  isReady,
  lookupEmail,
  merchantSlug,
  orderId,
  orderToken,
}: UseOrderSuccessLookupOptions) {
  const [order, setOrder] = useState<OrderData | null>(null);
  const [loading, setLoading] = useState(true);
  const [payerDetailsCopied, setPayerDetailsCopied] = useState(false);
  const [estimatedDeliveryDate, setEstimatedDeliveryDate] = useState<string>();

  useEffect(() => {
    if (!isReady || !orderId) {
      return;
    }

    // Same-route navigation (order A → order B) reuses this component
    // without remounting: clear the rendered order so A's details —
    // especially the Pay for Me payer handoff — are never shown or
    // copied under B's URL while B's lookup is in flight or fails.
    setOrder(null);
    setPayerDetailsCopied(false);
    setLoading(true);
    let cancelled = false;
    fetchStorefrontOrderData(
      orderId,
      merchantSlug,
      orderToken,
      lookupEmail
    ).then((data) => {
      // A superseded lookup resolving late must not overwrite the
      // current identity's state (or suppress its loading UI).
      if (cancelled) {
        return;
      }
      if (data) {
        setEstimatedDeliveryDate(
          new Date(Date.now() + DELIVERY_ESTIMATE_MS)
            .toISOString()
            .split('T')[0]
        );
        setOrder(data);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isReady, orderId, merchantSlug, orderToken, lookupEmail]);

  return {
    estimatedDeliveryDate,
    loading,
    order,
    payerDetailsCopied,
    setOrder,
    setPayerDetailsCopied,
  };
}
