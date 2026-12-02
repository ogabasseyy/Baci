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
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [eligibility, setEligibility] =
    useState<PayOnDeliveryEligibilityResult | null>(null);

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
  const normalizedCurrency = currency?.trim().toUpperCase() || null;
  const hasValidMerchantId = UUID_REGEX.test(resolvedMerchantId);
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

  useEffect(() => {
    if (!requestBody) {
      setEligibility(null);
      setFailed(false);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const baseUrl = EXPO_PUBLIC_API_URL.replace(/\/+$/, '');
    setLoading(true);
    setFailed(false);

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
