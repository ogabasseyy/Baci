'use client';

import {
  buildPayOnDeliveryEligibilityRequest,
  type PartitionedPayOnDeliveryCart,
  type PayOnDeliveryCartItemLike,
  type PayOnDeliveryDestinationInput,
  type PayOnDeliveryEligibilityResult,
  type PayOnDeliveryEligibilityResultState,
  resolvePayOnDeliveryEligibilityState,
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
  destination?: PayOnDeliveryDestinationInput | null;
  items: readonly T[];
}

export interface UsePayOnDeliveryEligibilityResult<T> {
  loading: boolean;
  failed: boolean;
  hasEvaluableItems: boolean;
  eligibility: PayOnDeliveryEligibilityResult | null;
  partitioned: PartitionedPayOnDeliveryCart<T>;
}

export function usePayOnDeliveryEligibility<
  T extends PayOnDeliveryEligibilityCartItem,
>({
  merchantId,
  merchantSlug,
  podMasterEnabled,
  currency = 'NGN',
  discountAmount = 0,
  destination,
  items,
}: UsePayOnDeliveryEligibilityOptions<T>): UsePayOnDeliveryEligibilityResult<T> {
  const [resultState, setResultState] =
    useState<PayOnDeliveryEligibilityResultState | null>(null);

  const { hasEvaluableItems, requestBody, requestKey } =
    buildPayOnDeliveryEligibilityRequest({
      merchantId,
      merchantSlug,
      podMasterEnabled,
      currency: currency || 'NGN',
      discountAmount,
      destination,
      items: items.map((item) => ({
        productId: item.product_id ?? item.productId ?? item.id,
        variantId: item.variantId,
        offerId: item.offerId,
        condition: item.condition,
        quantity: item.quantity,
        price: item.price,
        negotiatedPrice: item.negotiatedPrice,
        negotiationStatus: item.negotiationStatus,
      })),
    });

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

  return resolvePayOnDeliveryEligibilityState({
    items,
    podMasterEnabled,
    requestKey,
    hasEvaluableItems,
    resultState,
  });
}
