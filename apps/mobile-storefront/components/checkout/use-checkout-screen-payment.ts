import { payOnDeliveryReasonCopy } from '@baci/shared/contracts';
import { hasNegotiatedCheckoutItem } from '@baci/shared/lib/negotiation-policy';
import type { CheckoutStep } from '@/components/checkout/CheckoutStepper';
import { usePayOnDeliveryEligibility } from '@/hooks/usePayOnDeliveryEligibility';
import type { useCartStore } from '@/stores/cart-store';
import { calculateCheckoutAssuranceFee } from './checkout-order-builders';
import {
  CHECKOUT_MERCHANT_ID,
  CHECKOUT_MERCHANT_SLUG,
} from './checkout-screen.constants';
import {
  getPickupStationMode,
  isProviderStationPickupQuote,
} from './checkout-station-pickup';
import type { ShippingQuote } from './types';
import { useCheckoutPaymentController } from './use-checkout-payment-controller';

type CartItems = ReturnType<typeof useCartStore.getState>['items'];

/**
 * Payment-controller wiring for the checkout screen: assurance fee,
 * controller instance, and the controller fields the screen renders.
 * Extracted so CheckoutScreenView stays within the module-size cap.
 */
export function useCheckoutScreenPayment({
  appliedDiscountAmount = 0,
  appliedDiscountCode,
  customerId,
  customerPhone,
  deliveryFee,
  deliveryMethod,
  deliveryState,
  isAuthenticated,
  items,
  merchant,
  merchantId: legacyMerchantId,
  podEligible: legacyPodEligible,
  podLoading: legacyPodLoading,
  podReasonMessage: legacyPodReasonMessage,
  podScope,
  selectedQuote,
  step,
  subtotal,
  userId,
}: {
  appliedDiscountAmount?: number;
  appliedDiscountCode?: string | null;
  customerId?: string;
  customerPhone?: string | null;
  deliveryFee: number;
  deliveryMethod?: string | null;
  deliveryState?: string | null;
  isAuthenticated: boolean;
  items: CartItems;
  merchant?: {
    id?: string | null;
    slug?: string | null;
    country?: string | null;
    payout_currency?: string | null;
  } | null;
  merchantId?: string | null;
  podEligible?: boolean;
  podLoading?: boolean;
  podReasonMessage?: string | null;
  podScope?: {
    podEligible?: boolean;
    podLoading?: boolean;
    podReasonMessage?: string | null;
  };
  selectedQuote?: ShippingQuote;
  step: CheckoutStep;
  subtotal: number;
  userId?: string;
}) {
  const podEligible = podScope?.podEligible ?? legacyPodEligible;
  const podLoading = podScope?.podLoading ?? legacyPodLoading;
  const podReasonMessage = podScope?.podReasonMessage ?? legacyPodReasonMessage;
  const merchantId = merchant?.id ?? legacyMerchantId;
  const merchantSlug = merchant?.slug;
  const merchantCountry = merchant?.country;
  const currency = merchant?.payout_currency;
  const hasNegotiatedItems = hasNegotiatedCheckoutItem(items);
  const shouldCheckDestination = Boolean(
    podEligible && !podLoading && deliveryMethod && items.length > 0
  );
  const isMerchantPickupRate =
    selectedQuote?.provider === 'MERCHANT' &&
    selectedQuote.serviceTier === 'pickup';
  const isMerchantOfficePickup =
    deliveryMethod === 'pickup_station' &&
    !isProviderStationPickupQuote(selectedQuote) &&
    selectedQuote?.provider !== 'MERCHANT' &&
    getPickupStationMode({
      city: '',
      deliveryMethod,
      state: deliveryState ?? '',
      stationPickupQuote: selectedQuote,
    }).usesMerchantPickup;
  const effectivePodDeliveryMethod =
    deliveryMethod === 'pickup_station' &&
    (isMerchantPickupRate || isMerchantOfficePickup)
      ? 'pickup'
      : deliveryMethod;
  const destinationPod = usePayOnDeliveryEligibility({
    merchantId,
    merchantSlug,
    podMasterEnabled: shouldCheckDestination,
    currency,
    discountAmount: hasNegotiatedItems ? 0 : appliedDiscountAmount,
    destination: shouldCheckDestination
      ? {
          deliveryMethod: effectivePodDeliveryMethod,
          country: merchantCountry || 'NG',
          state: deliveryState || undefined,
        }
      : undefined,
    items: shouldCheckDestination ? items : [],
  });

  const resolvedPodLoading = shouldCheckDestination
    ? Boolean(podLoading) || destinationPod.loading
    : podLoading;
  const resolvedPodEligible = shouldCheckDestination
    ? !destinationPod.loading &&
      !destinationPod.failed &&
      destinationPod.eligibility?.eligible === true
    : podEligible;
  const resolvedPodReasonMessage =
    shouldCheckDestination && !destinationPod.loading
      ? destinationPod.failed || !destinationPod.eligibility
        ? 'Pay on Delivery eligibility could not be verified right now.'
        : !destinationPod.eligibility.eligible &&
            destinationPod.eligibility.reasonCode
          ? payOnDeliveryReasonCopy[destinationPod.eligibility.reasonCode]
          : podReasonMessage
      : podReasonMessage;

  const assuranceFee = calculateCheckoutAssuranceFee(items);
  const paymentController = useCheckoutPaymentController({
    ...(appliedDiscountCode !== undefined
      ? {
          appliedDiscountCode: hasNegotiatedItems ? null : appliedDiscountCode,
        }
      : {}),
    assuranceFee,
    customerId,
    customerPhone,
    deliveryFee,
    isAuthenticated,
    items,
    userId,
    merchantId: merchantId || CHECKOUT_MERCHANT_ID,
    merchantSlug: CHECKOUT_MERCHANT_SLUG,
    podEligible: resolvedPodEligible,
    podLoading: resolvedPodLoading,
    podReasonMessage: resolvedPodReasonMessage,
    step,
    subtotal,
  });
  const {
    availablePaymentMethods,
    displayTotal,
    orderTotals,
    paymentSettings,
    paymentTab,
    resetPaymentSelection,
    savings,
    selectedPayment,
    total,
    walletBalance,
    walletSelection,
  } = paymentController;

  return {
    assuranceFee,
    availablePaymentMethods,
    displayTotal,
    hasNegotiatedItems,
    orderTotals,
    paymentController,
    paymentSettings,
    paymentTab,
    resetPaymentSelection,
    savings,
    selectedPayment,
    total,
    walletBalance,
    walletSelection,
  };
}
