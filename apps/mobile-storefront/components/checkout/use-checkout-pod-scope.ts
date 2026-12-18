import {
  hasCompletePayOnDeliveryClassification,
  normalizePayOnDeliveryCheckoutGroup,
  type PayOnDeliveryCheckoutGroup,
  payOnDeliveryReasonCopy,
  selectCheckoutGroupItems,
} from '@baci/shared/contracts';
import { hasNegotiatedCheckoutItem } from '@baci/shared/lib/negotiation-policy';
import type { Href } from 'expo-router';
import { useMerchantPaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import { usePayOnDeliveryEligibility } from '@/hooks/usePayOnDeliveryEligibility';
import { getCartItemEffectivePrice } from '@/lib/cart-pricing';
import type { CartItem } from '@/stores/cart-store';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';

export function getCheckoutLoginHref(
  checkoutGroup: PayOnDeliveryCheckoutGroup = 'all'
): Href {
  const returnTo =
    checkoutGroup !== 'all'
      ? encodeURIComponent(`/checkout?group=${checkoutGroup}`)
      : '/checkout';
  return `/auth/login?returnTo=${returnTo}` as Href;
}

export interface MobileCheckoutGroupBanner {
  group: 'pod' | 'prepaid';
  activeCount: number;
  remainingCount: number;
}

interface UseCheckoutPodScopeParams {
  allItems: CartItem[];
  allSubtotal: number;
  groupParam?: string | null;
  clearCart: () => void | Promise<void>;
  removeItem?: (itemId: string) => void;
  appliedDiscountAmount?: number;
  currency?: string | null;
  merchantId?: string | null;
  merchantSlug?: string | null;
  isPrizeSimulation?: boolean;
}

export function useCheckoutPodScope({
  allItems,
  allSubtotal,
  groupParam,
  clearCart,
  removeItem,
  appliedDiscountAmount = 0,
  currency,
  merchantId,
  merchantSlug,
  isPrizeSimulation = false,
}: UseCheckoutPodScopeParams) {
  const { data: paymentSettings, isLoading: paymentSettingsLoading } =
    useMerchantPaymentSettings();
  const podMasterEnabled =
    !isPrizeSimulation && paymentSettings?.pay_on_delivery_enabled === true;
  const checkoutGroup = normalizePayOnDeliveryCheckoutGroup(groupParam);

  const fullPod = usePayOnDeliveryEligibility({
    merchantId,
    merchantSlug,
    podMasterEnabled,
    currency,
    items: allItems,
  });

  const scopedGroupNeedsResolution =
    !isPrizeSimulation && checkoutGroup !== 'all' && allItems.length > 0;

  const hasCompleteClassification =
    podMasterEnabled &&
    hasCompletePayOnDeliveryClassification(allItems, fullPod.eligibility);

  const awaitingGroupResolution =
    scopedGroupNeedsResolution &&
    (Boolean(paymentSettingsLoading) || (podMasterEnabled && fullPod.loading));

  const scopedGroupResolutionFailed =
    scopedGroupNeedsResolution &&
    !awaitingGroupResolution &&
    !hasCompleteClassification;

  const unresolvedScopedGroup =
    awaitingGroupResolution || scopedGroupResolutionFailed;

  const scopedItems: CartItem[] =
    checkoutGroup === 'all' || isPrizeSimulation
      ? allItems
      : unresolvedScopedGroup
        ? []
        : !podMasterEnabled
          ? selectCheckoutGroupItems(allItems, checkoutGroup, {}, false)
          : !fullPod.eligibility
            ? []
            : selectCheckoutGroupItems(
                allItems,
                checkoutGroup,
                fullPod.eligibility.itemEligibility,
                podMasterEnabled
              );

  const effectiveDiscountAmount = hasNegotiatedCheckoutItem(scopedItems)
    ? 0
    : appliedDiscountAmount;

  const scopedGroupEmpty =
    scopedGroupNeedsResolution &&
    !unresolvedScopedGroup &&
    scopedItems.length === 0;

  const scopedGroupBlocked = unresolvedScopedGroup || scopedGroupEmpty;

  const scopedGroupStatus: 'ready' | 'loading' | 'error' | 'empty' =
    awaitingGroupResolution
      ? 'loading'
      : scopedGroupResolutionFailed
        ? 'error'
        : scopedGroupEmpty
          ? 'empty'
          : 'ready';

  const isPartialGroup =
    !isPrizeSimulation &&
    checkoutGroup !== 'all' &&
    !scopedGroupBlocked &&
    scopedItems.length > 0 &&
    scopedItems.length < allItems.length;

  const subtotal = scopedGroupBlocked
    ? 0
    : isPartialGroup
      ? scopedItems.reduce(
          (sum, item) =>
            sum + getCartItemEffectivePrice(item) * (item.quantity ?? 1),
          0
        )
      : allSubtotal;

  const scopedItemIds =
    !isPrizeSimulation && checkoutGroup !== 'all'
      ? scopedGroupBlocked
        ? []
        : isPartialGroup
          ? scopedItems.map((item) => item.id)
          : undefined
      : undefined;

  const needsDiscountReeval =
    podMasterEnabled &&
    checkoutGroup !== 'prepaid' &&
    fullPod.hasEvaluableItems &&
    effectiveDiscountAmount > 0 &&
    scopedItems.length > 0;

  const discountedPod = usePayOnDeliveryEligibility({
    merchantId,
    merchantSlug,
    podMasterEnabled: needsDiscountReeval,
    currency,
    discountAmount: effectiveDiscountAmount,
    items: needsDiscountReeval ? scopedItems : [],
  });

  let podEligible = true;
  let podLoading = false;
  let podReasonMessage: string | null = null;

  if (!podMasterEnabled) {
    podEligible = false;
  } else if (checkoutGroup === 'prepaid') {
    podEligible = false;
    podReasonMessage =
      'You selected online payment for these items. Return to cart to check out Pay on Delivery items separately.';
  } else if (!fullPod.hasEvaluableItems) {
    podEligible = false;
    podReasonMessage =
      'Pay on Delivery eligibility could not be verified for your current cart items.';
  } else if (needsDiscountReeval) {
    if (discountedPod.loading) {
      podEligible = false;
      podLoading = true;
    } else if (discountedPod.failed || !discountedPod.eligibility) {
      podEligible = false;
      podReasonMessage =
        'Pay on Delivery eligibility could not be verified right now.';
    } else {
      podEligible = discountedPod.eligibility.eligible;
      const reasonCode = discountedPod.eligibility.reasonCode;
      podReasonMessage =
        !podEligible && reasonCode ? payOnDeliveryReasonCopy[reasonCode] : null;
    }
  } else if (fullPod.loading) {
    podEligible = false;
    podLoading = true;
  } else if (fullPod.failed || !fullPod.eligibility) {
    podEligible = false;
    podReasonMessage =
      'Pay on Delivery eligibility could not be verified right now.';
  } else if (checkoutGroup === 'pod' && fullPod.eligibility.podGroupSummary) {
    const summary = fullPod.eligibility.podGroupSummary;
    podEligible = summary.eligible;
    const reasonCode = summary.reasonCode ?? fullPod.eligibility.reasonCode;
    podReasonMessage =
      !podEligible && reasonCode ? payOnDeliveryReasonCopy[reasonCode] : null;
  } else {
    podEligible = fullPod.eligibility.eligible;
    const reasonCode = fullPod.eligibility.reasonCode;
    podReasonMessage =
      !podEligible && reasonCode ? payOnDeliveryReasonCopy[reasonCode] : null;
  }

  const clearCartForCheckout = async (): Promise<void> => {
    if (!isPartialGroup) {
      if (!isPrizeSimulation && checkoutGroup !== 'all' && scopedGroupBlocked) {
        const shared = useNativeSharedCartStore.getState();
        if (shared.enabled) {
          await shared.refresh?.();
        }
        return;
      }
      await clearCart();
      return;
    }
    const shared = useNativeSharedCartStore.getState();
    if (shared.enabled) {
      await shared.refresh?.();
      return;
    }
    for (const item of scopedItems) {
      removeItem?.(item.id);
    }
  };

  const checkoutGroupBanner: MobileCheckoutGroupBanner | null =
    isPartialGroup && (checkoutGroup === 'pod' || checkoutGroup === 'prepaid')
      ? {
          group: checkoutGroup,
          activeCount: scopedItems.length,
          remainingCount: Math.max(0, allItems.length - scopedItems.length),
        }
      : null;

  return {
    checkoutGroup,
    items: scopedItems,
    subtotal,
    scopedItemIds,
    scopedGroupBlocked,
    scopedGroupStatus,
    clearCartForCheckout,
    checkoutGroupBanner,
    podEligible,
    podLoading,
    podReasonMessage,
  };
}
