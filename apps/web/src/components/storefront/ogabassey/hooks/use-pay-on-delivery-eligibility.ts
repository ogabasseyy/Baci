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
  variantId?: string;
  quantity: number;
  negotiatedPrice?: number;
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
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [eligibility, setEligibility] =
    useState<PayOnDeliveryEligibilityResult | null>(null);

  const normalizedItems = items
    .map((item) => ({
      productId: (item.product_id ?? item.productId ?? item.id)
        .trim()
        .toLowerCase(),
      variantId:
        item.variantId && UUID_REGEX.test(item.variantId)
          ? item.variantId.toLowerCase()
          : null,
      quantity: Math.max(1, Math.floor(item.quantity || 1)),
      negotiatedPrice:
        typeof item.negotiatedPrice === 'number' &&
        Number.isFinite(item.negotiatedPrice) &&
        item.negotiatedPrice >= 0
          ? item.negotiatedPrice
          : null,
    }))
    .filter((item) => UUID_REGEX.test(item.productId));

  const hasEvaluableItems = normalizedItems.length > 0;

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

  useEffect(() => {
    if (!requestBody) {
      setEligibility(null);
      setFailed(false);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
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
            setEligibility(data);
            setFailed(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setEligibility(null);
            setFailed(true);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        });
    }, 120);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [requestBody]);

  const partitioned = partitionCartByPayOnDelivery(
    items,
    eligibility?.itemEligibility,
    podMasterEnabled
  );

  return { loading, failed, hasEvaluableItems, eligibility, partitioned };
}
