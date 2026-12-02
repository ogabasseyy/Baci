'use client';

import {
  type PartitionedPayOnDeliveryCart,
  type PayOnDeliveryCartItemLike,
  type PayOnDeliveryEligibilityResult,
  partitionCartByPayOnDelivery,
} from '@baci/shared/contracts';
import { useEffect, useState } from 'react';

export interface PayOnDeliveryEligibilityCartItem
  extends PayOnDeliveryCartItemLike {
  id: string;
  price?: number;
  variantId?: string;
  offerId?: string;
  condition?: string;
  quantity: number;
  negotiatedPrice?: number;
  negotiationStatus?: 'pending' | 'accepted' | 'rejected' | string | null;
}

interface UsePayOnDeliveryEligibilityOptions<
  T extends PayOnDeliveryEligibilityCartItem,
> {
  merchantId?: string | null;
  merchantSlug?: string | null;
  podMasterEnabled: boolean;
  currency?: string | null;
  discountAmount?: number;
  items: readonly T[];
}

export interface UsePayOnDeliveryEligibilityResult<T> {
  loading: boolean;
  failed: boolean;
  hasEvaluableItems: boolean;
  eligibility: PayOnDeliveryEligibilityResult | null;
  partitioned: PartitionedPayOnDeliveryCart<T>;
}

interface EligibilityResultState {
  key: string;
  eligibility: PayOnDeliveryEligibilityResult | null;
  failed: boolean;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function usePayOnDeliveryEligibility<
  T extends PayOnDeliveryEligibilityCartItem,
>({
  merchantId,
  merchantSlug,
  podMasterEnabled,
  currency = 'NGN',
  discountAmount = 0,
  items,
}: UsePayOnDeliveryEligibilityOptions<T>): UsePayOnDeliveryEligibilityResult<T> {
  const [resultState, setResultState] = useState<EligibilityResultState | null>(
    null
  );

  const normalizedItems = items
    .map((item) => ({
      productId: (item.product_id ?? item.productId ?? item.id)
        .trim()
        .toLowerCase(),
      variantId:
        item.variantId && UUID_REGEX.test(item.variantId)
          ? item.variantId.toLowerCase()
          : null,
      ...(item.offerId && UUID_REGEX.test(item.offerId)
        ? { offerId: item.offerId.toLowerCase() }
        : {}),
      ...(typeof item.condition === 'string' && item.condition.trim().length > 0
        ? { condition: item.condition.trim() }
        : {}),
      quantity: Math.max(1, Math.floor(item.quantity || 1)),
      negotiatedPrice:
        typeof item.negotiatedPrice === 'number' &&
        Number.isFinite(item.negotiatedPrice) &&
        item.negotiatedPrice >= 0 &&
        item.negotiationStatus !== 'pending' &&
        item.negotiationStatus !== 'rejected'
          ? item.negotiatedPrice
          : null,
    }))
    .filter((item) => UUID_REGEX.test(item.productId));

  const hasEvaluableItems = normalizedItems.length > 0;

  const pricingRevision = items
    .map((item) =>
      typeof item.price === 'number' && Number.isFinite(item.price)
        ? String(item.price)
        : ''
    )
    .join(',');

  const requestBody =
    podMasterEnabled && (merchantId || merchantSlug) && hasEvaluableItems
      ? JSON.stringify({
          ...(merchantId ? { merchantId } : {}),
          ...(merchantSlug ? { merchantSlug } : {}),
          currency: (currency || 'NGN').trim().toUpperCase(),
          discountAmount,
          items: normalizedItems,
        })
      : '';

  // Include catalog pricing revision in the invalidation fingerprint so in-place
  // cart price refreshes recheck eligibility while prices stay server-resolved.
  const requestKey = requestBody ? `${requestBody}|${pricingRevision}` : '';

  useEffect(() => {
    if (!requestKey || !requestBody) {
      setResultState(null);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetch('/api/storefront/pay-on-delivery/eligibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) {
            throw new Error(`POD eligibility HTTP ${res.status}`);
          }
          return (await res.json()) as PayOnDeliveryEligibilityResult;
        })
        .then((data) => {
          if (!controller.signal.aborted) {
            setResultState({
              key: requestKey,
              eligibility: data,
              failed: false,
            });
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setResultState({
              key: requestKey,
              eligibility: null,
              failed: true,
            });
          }
        });
    }, 120);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [requestBody, requestKey]);

  // Synchronously invalidate prior results whenever requestKey changes so
  // scoped checkout never submits or classifies items with stale eligibility.
  const matchesCurrentRequest =
    Boolean(requestKey) && resultState?.key === requestKey;
  const eligibility = matchesCurrentRequest ? resultState.eligibility : null;
  const failed = matchesCurrentRequest ? resultState.failed : false;
  const loading = Boolean(requestKey) && !matchesCurrentRequest;

  const partitioned = partitionCartByPayOnDelivery(
    items,
    eligibility?.itemEligibility,
    podMasterEnabled
  );

  return { loading, failed, hasEvaluableItems, eligibility, partitioned };
}
