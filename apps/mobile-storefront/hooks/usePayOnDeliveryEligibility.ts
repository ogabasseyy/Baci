import {
  buildPayOnDeliveryEligibilityRequest,
  type PartitionedPayOnDeliveryCart,
  type PayOnDeliveryDestinationInput,
  type PayOnDeliveryEligibilityResult,
  type PayOnDeliveryEligibilityResultState,
  resolvePayOnDeliveryEligibilityState,
} from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { EXPO_PUBLIC_API_URL } from '@/env';
import { CONFIG } from '@/lib/config';
import type { CartItem } from '@/stores/cart-store';

export interface UsePayOnDeliveryEligibilityOptions {
  merchantId?: string | null;
  merchantSlug?: string | null;
  podMasterEnabled: boolean;
  currency?: string | null;
  discountAmount?: number;
  destination?: PayOnDeliveryDestinationInput | null;
  items: readonly CartItem[];
}

export interface UsePayOnDeliveryEligibilityResult {
  loading: boolean;
  failed: boolean;
  hasEvaluableItems: boolean;
  eligibility: PayOnDeliveryEligibilityResult | null;
  partitioned: PartitionedPayOnDeliveryCart<CartItem>;
}

export function usePayOnDeliveryEligibility({
  merchantId,
  merchantSlug,
  podMasterEnabled,
  currency,
  discountAmount = 0,
  destination,
  items,
}: UsePayOnDeliveryEligibilityOptions): UsePayOnDeliveryEligibilityResult {
  const [resultState, setResultState] =
    useState<PayOnDeliveryEligibilityResultState | null>(null);

  const { hasEvaluableItems, requestBody, requestKey } =
    buildPayOnDeliveryEligibilityRequest({
      merchantId: merchantId || CONFIG.MERCHANT_ID,
      merchantSlug: merchantSlug || CONFIG.MERCHANT_SLUG,
      podMasterEnabled,
      currency,
      discountAmount,
      destination,
      items: items.map((item) => ({
        productId: item.product_id || item.id,
        variantId: item.variant_id,
        offerId: item.offer_id,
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
    const baseUrl = EXPO_PUBLIC_API_URL.replace(/\/+$/, '');

    const timer = setTimeout(() => {
      void fetch(`${baseUrl}/api/storefront/pay-on-delivery/eligibility`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) {
            throw new Error(`POD eligibility HTTP ${response.status}`);
          }
          return (await response.json()) as PayOnDeliveryEligibilityResult;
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
