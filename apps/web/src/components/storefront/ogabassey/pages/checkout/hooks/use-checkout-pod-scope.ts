'use client';

import {
  hasCompletePayOnDeliveryClassification,
  normalizePayOnDeliveryCheckoutGroup,
  type PayOnDeliveryCheckoutGroup,
  type PayOnDeliveryDestinationInput,
  type PayOnDeliveryEligibilityResult,
  payOnDeliveryReasonCopy,
  selectCheckoutGroupItems,
} from '@baci/shared/contracts';
import type { CartItem } from '@/hooks/cart';
import { usePayOnDeliveryEligibility } from '../../../hooks/use-pay-on-delivery-eligibility';

export interface CheckoutGroupBanner {
  group: 'pod' | 'prepaid';
  activeCount: number;
  remainingCount: number;
}

interface UseCheckoutPodGroupOptions {
  cart: readonly CartItem[];
  groupParam: string | null | undefined;
  merchantId?: string | null;
  merchantSlug?: string | null;
  podMasterEnabled: boolean;
  currencyCode: string;
}

export function useCheckoutPodGroup({
  cart,
  groupParam,
  merchantId,
  merchantSlug,
  podMasterEnabled,
  currencyCode,
}: UseCheckoutPodGroupOptions) {
  const checkoutGroup = normalizePayOnDeliveryCheckoutGroup(groupParam);
  const fullPod = usePayOnDeliveryEligibility({
    merchantId,
    merchantSlug,
    podMasterEnabled,
    currency: currencyCode,
    items: cart,
  });

  const scopedGroupNeedsResolution = checkoutGroup !== 'all' && cart.length > 0;

  const hasCompleteClassification =
    podMasterEnabled &&
    hasCompletePayOnDeliveryClassification(cart, fullPod.eligibility);

  const awaitingGroupResolution =
    scopedGroupNeedsResolution && podMasterEnabled && fullPod.loading;

  const scopedGroupResolutionFailed =
    scopedGroupNeedsResolution &&
    !awaitingGroupResolution &&
    !hasCompleteClassification;

  const scopedGroupBlocked =
    awaitingGroupResolution || scopedGroupResolutionFailed;

  const groupedCart: CartItem[] =
    checkoutGroup === 'all'
      ? [...cart]
      : scopedGroupBlocked
        ? []
        : !podMasterEnabled
          ? selectCheckoutGroupItems(cart, checkoutGroup, {}, false)
          : !fullPod.eligibility
            ? [...cart]
            : selectCheckoutGroupItems(
                cart,
                checkoutGroup,
                fullPod.eligibility.itemEligibility,
                podMasterEnabled
              );

  const isPartialGroup =
    checkoutGroup !== 'all' &&
    !scopedGroupBlocked &&
    groupedCart.length > 0 &&
    groupedCart.length < cart.length;
  const remainingCount = Math.max(0, cart.length - groupedCart.length);

  const checkoutGroupBanner: CheckoutGroupBanner | null =
    isPartialGroup && (checkoutGroup === 'pod' || checkoutGroup === 'prepaid')
      ? {
          group: checkoutGroup,
          activeCount: groupedCart.length,
          remainingCount,
        }
      : null;

  return {
    checkoutGroup,
    groupedCart,
    isPartialGroup,
    awaitingGroupResolution,
    scopedGroupResolutionFailed,
    scopedGroupBlocked,
    checkoutGroupBanner,
    fullEligibility: fullPod.eligibility,
    fullLoading: fullPod.loading,
    fullFailed: fullPod.failed,
    hasEvaluableItems: fullPod.hasEvaluableItems,
  };
}

interface UseActiveGroupPodEligibilityOptions {
  checkoutGroup: PayOnDeliveryCheckoutGroup;
  checkoutCart: readonly CartItem[];
  discountAmount: number;
  destination?: PayOnDeliveryDestinationInput | null;
  merchantId?: string | null;
  merchantSlug?: string | null;
  podMasterEnabled: boolean;
  currencyCode: string;
  fullEligibility: PayOnDeliveryEligibilityResult | null;
  fullLoading: boolean;
  fullFailed: boolean;
  hasEvaluableItems: boolean;
}

export function useActiveGroupPodEligibility({
  checkoutGroup,
  checkoutCart,
  discountAmount,
  destination,
  merchantId,
  merchantSlug,
  podMasterEnabled,
  currencyCode,
  fullEligibility,
  fullLoading,
  fullFailed,
  hasEvaluableItems,
}: UseActiveGroupPodEligibilityOptions): {
  podEligible: boolean;
  podLoading: boolean;
  podReasonMessage: string | null;
} {
  const hasDestination = Boolean(
    destination &&
      (destination.deliveryMethod?.trim() ||
        destination.country?.trim() ||
        destination.state?.trim() ||
        destination.countryCode?.trim() ||
        destination.subdivisionCode?.trim())
  );
  const needsDiscountReeval =
    podMasterEnabled &&
    checkoutGroup !== 'prepaid' &&
    hasEvaluableItems &&
    (discountAmount > 0 || hasDestination) &&
    checkoutCart.length > 0;

  const discountedPod = usePayOnDeliveryEligibility({
    merchantId,
    merchantSlug,
    podMasterEnabled: needsDiscountReeval,
    currency: currencyCode,
    discountAmount,
    destination: hasDestination ? destination : undefined,
    items: needsDiscountReeval ? checkoutCart : [],
  });

  if (!podMasterEnabled) {
    return { podEligible: false, podLoading: false, podReasonMessage: null };
  }

  if (checkoutGroup === 'prepaid') {
    return {
      podEligible: false,
      podLoading: false,
      podReasonMessage:
        'You selected online payment for these items. Return to cart to check out Pay on Delivery items separately.',
    };
  }

  if (!hasEvaluableItems) {
    return {
      podEligible: false,
      podLoading: false,
      podReasonMessage:
        'Pay on Delivery eligibility could not be verified for your current cart items.',
    };
  }

  if (needsDiscountReeval) {
    if (discountedPod.loading) {
      return { podEligible: false, podLoading: true, podReasonMessage: null };
    }
    if (discountedPod.failed || !discountedPod.eligibility) {
      return {
        podEligible: false,
        podLoading: false,
        podReasonMessage:
          'Pay on Delivery eligibility could not be verified right now.',
      };
    }
    const reasonCode = discountedPod.eligibility.reasonCode;
    return {
      podEligible: discountedPod.eligibility.eligible,
      podLoading: false,
      podReasonMessage:
        !discountedPod.eligibility.eligible && reasonCode
          ? payOnDeliveryReasonCopy[reasonCode]
          : null,
    };
  }

  if (fullLoading) {
    return { podEligible: false, podLoading: true, podReasonMessage: null };
  }

  if (fullFailed || !fullEligibility) {
    return {
      podEligible: false,
      podLoading: false,
      podReasonMessage:
        'Pay on Delivery eligibility could not be verified right now.',
    };
  }

  if (checkoutGroup === 'pod' && fullEligibility.podGroupSummary) {
    const reasonCode =
      fullEligibility.podGroupSummary.reasonCode ?? fullEligibility.reasonCode;
    return {
      podEligible: fullEligibility.podGroupSummary.eligible,
      podLoading: false,
      podReasonMessage:
        !fullEligibility.podGroupSummary.eligible && reasonCode
          ? payOnDeliveryReasonCopy[reasonCode]
          : null,
    };
  }

  const reasonCode = fullEligibility.reasonCode;
  return {
    podEligible: fullEligibility.eligible,
    podLoading: false,
    podReasonMessage:
      !fullEligibility.eligible && reasonCode
        ? payOnDeliveryReasonCopy[reasonCode]
        : null,
  };
}
