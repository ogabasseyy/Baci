import {
  type PartitionedPayOnDeliveryCart,
  type PayOnDeliveryEligibilityResult,
  partitionCartByPayOnDelivery,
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
  items: readonly CartItem[];
}

export interface UsePayOnDeliveryEligibilityResult {
  loading: boolean;
  failed: boolean;
  hasEvaluableItems: boolean;
  eligibility: PayOnDeliveryEligibilityResult | null;
  partitioned: PartitionedPayOnDeliveryCart<CartItem>;
}

interface EligibilityResultState {
  key: string;
  eligibility: PayOnDeliveryEligibilityResult | null;
  failed: boolean;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function usePayOnDeliveryEligibility({
  merchantId,
  merchantSlug,
  podMasterEnabled,
  currency,
  discountAmount = 0,
  items,
}: UsePayOnDeliveryEligibilityOptions): UsePayOnDeliveryEligibilityResult {
  const [resultState, setResultState] = useState<EligibilityResultState | null>(
    null
  );

  const resolvedMerchantId = (merchantId || CONFIG.MERCHANT_ID || '').trim();
  const resolvedMerchantSlug = (
    merchantSlug ||
    CONFIG.MERCHANT_SLUG ||
    ''
  ).trim();

  const normalizedItems = items
    .map((item) => ({
      productId: (item.product_id || item.id || '').trim().toLowerCase(),
      variantId:
        item.variant_id && UUID_REGEX.test(item.variant_id)
          ? item.variant_id.toLowerCase()
          : null,
      ...(item.offer_id && UUID_REGEX.test(item.offer_id)
        ? { offerId: item.offer_id.toLowerCase() }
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
  const normalizedCurrency = currency?.trim().toUpperCase() || null;
  const hasValidMerchantId = UUID_REGEX.test(resolvedMerchantId);
  const pricingRevision = items
    .map((item) =>
      typeof item.price === 'number' && Number.isFinite(item.price)
        ? String(item.price)
        : ''
    )
    .join(',');

  const requestBody =
    podMasterEnabled &&
    (hasValidMerchantId || Boolean(resolvedMerchantSlug)) &&
    hasEvaluableItems
      ? JSON.stringify({
          ...(hasValidMerchantId
            ? { merchantId: resolvedMerchantId.toLowerCase() }
            : {}),
          ...(resolvedMerchantSlug
            ? { merchantSlug: resolvedMerchantSlug }
            : {}),
          ...(normalizedCurrency ? { currency: normalizedCurrency } : {}),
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
