import { router } from 'expo-router';
import { useIsMountedRef } from '@/components/bnpl-checkout/use-is-mounted-ref';
import { useMerchant } from '@/hooks/use-merchant';
import { recordScopedOrderCartCleanup } from '@/lib/scoped-order-cart-cleanup';
import type { ShippingAddressInput } from '@/lib/validation';
import { getFullyPaidStoreCreditPaymentMethod } from '@/lib/wallet-payment-helpers';
import { trackCheckoutStep } from '@/services/analytics';
import { useNativeSharedCartStore } from '@/stores/native-shared-cart-store';
import { abortIfCartPricesStale } from './abort-if-cart-prices-stale';
import { acquireCheckoutSubmitFence } from './acquire-checkout-submit-fence';
import { captureSubmittedCheckoutCart } from './capture-submitted-checkout-cart';
import { createCheckoutSnapshot } from './checkout-order-builders';
import {
  blockIfMixedPrizeCart,
  cartHasVoucherLine,
} from './checkout-prize-cart-guard';
import { CHECKOUT_MERCHANT_ID } from './checkout-screen.constants';
import { resolveCheckoutStoreCreditSelections } from './checkout-store-credit';
import { handleCheckoutSubmitError } from './checkout-submit-error';
import { createSubmittedOrderIdentity } from './checkout-submit-order-identity';
import { tryCaptureCheckoutSubmitRollbackState } from './checkout-submit-rollback-state';
import { validateCheckoutSubmission } from './checkout-submit-validation';
import { completeOxygenCheckout } from './complete-oxygen-checkout';
import { completeSubmittedOrder } from './complete-submitted-order';
import { createOrSubmitCheckoutOrder } from './create-or-submit-checkout-order';
import { resolvePaymentMethodAndGuardOxygen } from './resolve-payment-method-and-guard-oxygen';
import { resolveSharedCartCheckoutBinding } from './resolve-shared-cart-checkout-binding';
import { restoreEmptiedCheckoutCart } from './restore-emptied-checkout-cart';
import { trackSubmittedCheckoutGeneration } from './track-submitted-checkout-generation';
import { getCheckoutLoginHref } from './use-checkout-pod-scope';
import type { UseCheckoutSubmitParams } from './use-checkout-submit.types';

export type { UseCheckoutSubmitParams };
export function useCheckoutSubmit({
  accountPassword,
  onRedvaultOrder,
  onShippingQuoteAccepted,
  onShippingQuoteRejected,
  appliedDiscountCode,
  billingCompanyName,
  invoiceDueDays,
  availablePaymentMethods,
  clearCart,
  currentShippingQuoteContextKey,
  customer,
  deliveryFee,
  deliveryMethod,
  getLiveSavingsSelection,
  getShippingProvider,
  isAuthenticated,
  isLoadingQuotes,
  isOrderInFlight,
  isProcessing,
  mobileCheckoutIdempotencyRef,
  orderTotals,
  paymentSettings,
  paymentTab,
  resolvedShippingQuoteContextKey,
  requiresShippingQuote,
  saveAsDefaultAddress,
  saveDetails,
  checkoutGroup = 'all',
  scopedGroupBlocked = false,
  scopedItemIds,
  selectedPayment,
  selectedQuote,
  selectedSavedAddressId,
  setIsProcessing,
  setStep,
  walletBalance,
  walletSelection,
  promptOpenOxygenChoice,
  ...finalization
}: UseCheckoutSubmitParams) {
  const merchantId = useMerchant().data?.id || CHECKOUT_MERCHANT_ID;
  const isMountedRef = useIsMountedRef();
  return async (address: ShippingAddressInput) => {
    if (scopedGroupBlocked) return;
    const submittedCart = captureSubmittedCheckoutCart(
      selectedPayment,
      scopedItemIds
    );
    const { checkoutGenerationSnapshot, itemsSnapshot } = submittedCart;
    if (blockIfMixedPrizeCart(itemsSnapshot)) return;
    const isVoucherOnlyCart = cartHasVoucherLine(itemsSnapshot);
    if (
      !validateCheckoutSubmission({
        availablePaymentMethods,
        currentShippingQuoteContextKey,
        deliveryMethod,
        isLoadingQuotes,
        isOrderInFlight,
        isProcessing,
        itemsLength: itemsSnapshot.length,
        requiresShippingQuote,
        resolvedShippingQuoteContextKey,
        selectedPayment,
        selectedQuote,
        setStep,
      }) ||
      !selectedPayment ||
      !paymentTab
    )
      return;
    if (selectedPayment === 'oxygen' && !isAuthenticated) {
      router.push(getCheckoutLoginHref(checkoutGroup));
      return;
    }
    // The REDVAULT fence holds the in-flight latch until completion.
    const submitFence = await acquireCheckoutSubmitFence({
      accountPassword,
      address,
      clearCart,
      customer,
      isAuthenticated,
      isOrderInFlight,
      onRedvaultOrder,
      saveAsDefaultAddress,
      saveDetails,
      selectedPayment,
      selectedSavedAddressId,
    });
    if (!submitFence) return;
    const { customerEmail, customerName, customerPhone } = submitFence;
    setIsProcessing(true);
    const orderIdentity = createSubmittedOrderIdentity();
    // Hoisted for the rollback path, which re-freezes these on cart restore.
    let submitCreditFields: Record<string, unknown> | undefined;
    let submitHadSortMarker: boolean | undefined;
    // Inconclusive marker read: the catch path skips cleanup.
    let rollbackCaptureInconclusive = false;
    const submittedGeneration = trackSubmittedCheckoutGeneration(
      checkoutGenerationSnapshot
    );
    try {
      if (
        !useNativeSharedCartStore.getState().enabled &&
        (await abortIfCartPricesStale(itemsSnapshot, merchantId))
      ) {
        return;
      }
      const resolvedBinding = resolveSharedCartCheckoutBinding({
        itemsSnapshot,
        setStep,
      });
      if (!resolvedBinding) return;
      const { binding: sharedCartBinding, items: boundItemsSnapshot } =
        resolvedBinding;
      const snapshot = createCheckoutSnapshot(
        boundItemsSnapshot,
        deliveryFee,
        orderTotals?.taxAmount ?? 0
      );
      const { liveSavingsSelection, liveWalletSelection } =
        resolveCheckoutStoreCreditSelections({
          appliedDiscountCode,
          getLiveSavingsSelection,
          itemsSnapshot: boundItemsSnapshot,
          paymentTab,
          selectedPayment,
          snapshotTotal: snapshot.total,
          walletBalance,
          walletSelection,
        });
      const paymentPlan = await resolvePaymentMethodAndGuardOxygen({
        expectedUserId: finalization.user?.id ?? undefined,
        isVoucherOnlyCart,
        liveSavingsSelection,
        liveWalletSelection,
        merchantId,
        promptOpenOxygenChoice,
        selectedPayment,
        snapshotTotal: snapshot.total,
      });
      if (!paymentPlan) return;
      const { isBNPL, isZeroBalanceOrder, paymentMethodForOrder } = paymentPlan;
      trackCheckoutStep('review');
      const submittedOrder = await createOrSubmitCheckoutOrder({
        address,
        appliedDiscountCode,
        billingCompanyName,
        invoiceDueDays,
        boundItemsSnapshot,
        checkoutGeneration: checkoutGenerationSnapshot,
        customerEmail,
        customerName,
        customerPhone,
        deliveryMethod,
        getShippingProvider,
        isAuthenticated,
        isBNPL,
        isOrderInFlight,
        isVoucherOnlyCart,
        isZeroBalanceOrder,
        liveSavingsSelection,
        liveWalletSelection,
        mobileCheckoutIdempotencyRef,
        onOrderCreated: (createdOrderId) => {
          orderIdentity.captureCreatedOrder(createdOrderId);
          recordScopedOrderCartCleanup(createdOrderId, scopedItemIds);
          onShippingQuoteAccepted?.();
        },
        paymentMethodForOrder,
        paymentSettings,
        selectedPayment,
        selectedQuote,
        setIsProcessing,
        sharedCartBinding,
        snapshot,
        walletSelection,
      });
      if (!submittedOrder) return;
      const { creditFields, orderResponse } = submittedOrder;
      submittedGeneration.track(orderResponse);
      const rollbackCapture = await tryCaptureCheckoutSubmitRollbackState(
        submittedGeneration.current(),
        creditFields
      );
      if (!rollbackCapture.ok) {
        // Preserve the order and cart when rollback metadata is inconclusive.
        rollbackCaptureInconclusive = true;
        throw new Error(
          'Checkout verification timed out; your cart is unchanged.'
        );
      }
      submitCreditFields = rollbackCapture.creditFields;
      submitHadSortMarker = rollbackCapture.hadSortMarker;
      recordScopedOrderCartCleanup(orderResponse.order.id, scopedItemIds);
      if (
        selectedPayment === 'oxygen' &&
        !isZeroBalanceOrder &&
        orderResponse.amountDueToGateway > 0
      ) {
        await completeOxygenCheckout({
          clearCart,
          generation: submittedGeneration.current(),
          itemsSnapshot,
          orderId: orderResponse.order.id,
          scopedItemIds,
          sharedCartBinding,
        });
        return;
      }
      await completeSubmittedOrder({
        accountPassword,
        address,
        checkoutCartIdentity: submittedCart.checkoutCartIdentity,
        checkoutGeneration: submittedGeneration.current(),
        clearCart,
        completedPaymentMethod:
          getFullyPaidStoreCreditPaymentMethod(orderResponse) ??
          selectedPayment,
        customer,
        customerEmail,
        customerName,
        customerPhone,
        isAuthenticated,
        isMountedRef,
        isOrderInFlight,
        itemsSnapshot: boundItemsSnapshot,
        merchantId,
        onRedvaultOrder,
        order: orderResponse.order,
        orderNumber:
          orderResponse.order.order_number ||
          orderResponse.order.id.slice(0, 8).toUpperCase(),
        orderResponse,
        saveAsDefaultAddress,
        saveDetails,
        selectedPayment,
        selectedSavedAddressId,
        setIsProcessing,
        snapshot,
        ...finalization,
      });
    } catch (error) {
      if (!rollbackCaptureInconclusive) {
        await restoreEmptiedCheckoutCart({
          cartWideNegotiationActive: submittedCart.groupNegotiationSnapshot,
          checkoutGeneration: submittedGeneration.current(),
          creditFields: submitCreditFields,
          hadSortMarker: submitHadSortMarker,
          itemsSnapshot,
        });
      }
      handleCheckoutSubmitError(
        error,
        selectedPayment,
        orderIdentity.createdOrderId,
        () => (isMountedRef.current ? onShippingQuoteRejected?.() : undefined)
      );
    } finally {
      setIsProcessing(false);
      isOrderInFlight.current = false;
    }
  };
}
