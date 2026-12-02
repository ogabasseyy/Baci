import React, { useRef } from 'react';
import { Platform } from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { CheckoutBottomAction } from '@/components/checkout/CheckoutBottomAction';
import { CheckoutHeader } from '@/components/checkout/CheckoutHeader';
import { CheckoutPaymentReplay } from '@/components/checkout/CheckoutPaymentReplay';
import { CheckoutStepContent } from '@/components/checkout/CheckoutStepContent';
import {
  type CheckoutStep,
  CheckoutStepper,
} from '@/components/checkout/CheckoutStepper';
import { PatternedBackground } from '@/components/storefront/PatternedBackground';
import AppKeyboardContainer from '@/components/ui/AppKeyboardContainer';
import { AddressSuggestionsProvider } from '@/components/ui/address-suggestions-portal';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuthStatus } from '@/hooks/use-auth-guard';
import { useMerchant } from '@/hooks/use-merchant';
import { useWarmMerchantPaymentSettings } from '@/hooks/use-warm-merchant-payment-settings';
import type { MobileCheckoutIdempotencyState } from '@/lib/checkout-order-idempotency';
import { CheckoutOverlays } from './CheckoutOverlays';
import { checkoutScreenViewStyles as styles } from './CheckoutScreenView.styles';
import { CheckoutTopNotices } from './CheckoutTopNotices';
import { isPrizeOnlyCheckout } from './checkout-prize-display';
import type { CheckoutScreenViewProps } from './checkout-prize-simulation.types';
import type { AppliedDiscount } from './DiscountCodeInput';
import { isCheckoutContinueReady } from './is-checkout-address-continue-ready';
import { getMerchantPickupLocation } from './merchant-pickup-location';
import { CheckoutDiscount } from './redvault/CheckoutDiscount';
import {
  discountedCheckoutTotal,
  getRedvaultCompatibleDiscount,
} from './redvault/get-redvault-compatible-discount';
import { useCheckoutAddressState } from './use-checkout-address-state';
import { useCheckoutCryptoPayment } from './use-checkout-crypto-payment';
import { useCheckoutCtaAnimation } from './use-checkout-cta-animation';
import { useCheckoutNavigation } from './use-checkout-navigation';
import { useCheckoutScopedCart } from './use-checkout-scoped-cart';
import { useCheckoutScreenPayment } from './use-checkout-screen-payment';
import { useCheckoutStepActions } from './use-checkout-step-actions';
import { useRedvaultReview } from './use-redvault-review';
import { walletFundedTransferSubmitParams } from './wallet-funded-transfer-submit-params';

export function CheckoutScreenView({
  prizeSimulation,
}: CheckoutScreenViewProps = {}) {
  // Reconcile lines stamped pending while the setting was unknown: a
  // cold deep link to /checkout never mounts the tab layout's warm-up.
  useWarmMerchantPaymentSettings();
  const colorScheme = useColorScheme();
  const colors = Colors[colorScheme ?? 'light'];
  const isDark = (colorScheme ?? 'light') === 'dark';
  const insets = useSafeAreaInsets();
  const { customer, isAuthenticated, user } = useAuthStatus();
  const { data: merchant } = useMerchant();
  const merchantPickupLocation = getMerchantPickupLocation(merchant);
  const [step, setStep] = React.useState<CheckoutStep>('address');
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [appliedDiscount, setAppliedDiscount] =
    React.useState<AppliedDiscount | null>(null);
  const { cartReview, clearCart, items, podScope, subtotal } =
    useCheckoutScopedCart({
      appliedDiscountAmount: appliedDiscount?.discountAmount ?? 0,
      currency: merchant?.payout_currency,
      merchantId: merchant?.id,
      merchantSlug: merchant?.slug,
      prizeSimulation,
    });
  const isOrderInFlight = useRef(false);
  const mobileCheckoutIdempotencyRef =
    useRef<MobileCheckoutIdempotencyState | null>(null);
  const animatedCtaArrowStyle = useCheckoutCtaAnimation(isProcessing);
  const addressState = useCheckoutAddressState({
    analyticsEnabled: !prizeSimulation,
    customer,
    isAuthenticated,
    items,
    subtotal,
    user,
  });
  const {
    accountPassword,
    form,
    saveDetails,
    savedAddresses: savedAddressState,
    shipping,
    isAddressComplete,
    watchedCity,
    watchedState,
  } = addressState;
  const { handleSubmit, setValue } = form;
  const {
    currentShippingQuoteContextKey,
    deliveryFee,
    deliveryMethod,
    isCurrentQuoteContext,
    isLoadingQuotes,
    resolvedShippingQuoteContextKey,
    requiresShippingQuote,
    selectedQuote,
  } = shipping;
  const { handleBack } = useCheckoutNavigation({
    isOrderInFlight,
    isPrizeSimulation: Boolean(prizeSimulation),
    setStep,
    step,
  });
  const {
    assuranceFee,
    availablePaymentMethods,
    displayTotal,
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
  } = useCheckoutScreenPayment({
    appliedDiscountCode: appliedDiscount?.code ?? null,
    customerId: customer?.id,
    customerPhone: customer?.phone,
    deliveryFee,
    isAuthenticated,
    items,
    merchantId: merchant?.id,
    podEligible: podScope.podEligible,
    podLoading: podScope.podLoading,
    podReasonMessage: podScope.podReasonMessage,
    step,
    subtotal,
    userId: user?.id,
  });
  const { getLiveSavingsSelection } = savings;
  const { closeRedvaultReview, openRedvaultReview, redvaultReview } =
    useRedvaultReview({
      resetPaymentSelection,
      setStep,
    });
  const crypto = useCheckoutCryptoPayment({
    isOrderInFlight,
    setIsProcessing,
    total,
  });
  const compatibleDiscount = getRedvaultCompatibleDiscount(
    selectedPayment,
    appliedDiscount
  );
  const { handleContinue, handlePlaceOrder } = useCheckoutStepActions({
    onRedvaultOrder: openRedvaultReview,
    invalidateShippingQuote: shipping.invalidateShippingQuote,
    accountPassword,
    appliedDiscountCode: compatibleDiscount?.code ?? null,
    availablePaymentMethods,
    clearCart,
    currentShippingQuoteContextKey,
    customer,
    deliveryFee,
    deliveryMethod,
    getLiveSavingsSelection,
    getShippingProvider: shipping.getShippingProvider,
    isAuthenticated,
    isLoadingQuotes,
    isOrderInFlight,
    isProcessing,
    isPrizeSimulation: Boolean(prizeSimulation),
    mobileCheckoutIdempotencyRef,
    merchantPickupLocation,
    onPrizeSimulationComplete: prizeSimulation?.onComplete,
    orderTotals,
    paymentSettings,
    paymentTab,
    resolvedShippingQuoteContextKey,
    requiresShippingQuote,
    resetPaymentSelection,
    saveAsDefaultAddress: savedAddressState.saveAsDefaultAddress,
    saveDetails,
    scopedItemIds: podScope.scopedItemIds,
    selectedPayment,
    selectedQuote,
    selectedSavedAddressId: savedAddressState.selectedSavedAddressId,
    setIsProcessing,
    setPendingOrder: crypto.setPendingOrder,
    setShowCryptoSelection: crypto.setShowCryptoSelection,
    setStep,
    user,
    walletBalance,
    ...walletFundedTransferSubmitParams(paymentController),
    walletSelection,
    handleSubmit,
    setIsContactCollapsed: savedAddressState.setIsContactCollapsed,
    setIsDeliveryCollapsed: savedAddressState.setIsDeliveryCollapsed,
    setValue,
    step,
  });
  return (
    <AddressSuggestionsProvider>
      {process.env.EXPO_PUBLIC_CHECKOUT_REPLAY_ENABLED === 'true' &&
        merchant?.slug === 'ogabassey' &&
        !prizeSimulation &&
        !isProcessing &&
        step === 'payment' &&
        paymentTab === 'installments' && <CheckoutPaymentReplay />}
      <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
        <PatternedBackground
          backgroundColor={colors.background}
          isDark={isDark}
        />
        <CheckoutHeader colors={colors} onBack={handleBack} />
        <AppKeyboardContainer
          style={[styles.contentShell, { backgroundColor: 'transparent' }]}
        >
          <CheckoutTopNotices
            cartReview={cartReview}
            checkoutGroupBanner={podScope.checkoutGroupBanner}
            scopedGroupStatus={podScope.scopedGroupStatus}
            items={items}
            simulation={Boolean(prizeSimulation)}
            textColor={colors.text}
          />
          <CheckoutStepper
            step={step}
            setStep={setStep}
            itemCount={items.reduce((acc, item) => acc + item.quantity, 0)}
            colors={colors}
            isDark={isDark}
            isPrizeSimulation={Boolean(prizeSimulation)}
          />
          <CheckoutStepContent
            addressState={addressState}
            assuranceFee={assuranceFee}
            colors={colors}
            formContentPaddingBottom={116 + insets.bottom}
            isAuthenticated={isAuthenticated}
            isDark={isDark}
            items={items}
            merchantPickupLocation={merchantPickupLocation}
            paymentController={paymentController}
            prizeSimulation={Boolean(prizeSimulation)}
            setStep={setStep}
            step={step}
            subtotal={subtotal}
          />
          <CheckoutDiscount
            visible={
              step === 'payment' &&
              !prizeSimulation &&
              selectedPayment !== 'uba_redvault'
            }
            subtotal={subtotal}
            productIds={items.map((item) => item.product_id)}
            appliedDiscount={appliedDiscount}
            onChange={setAppliedDiscount}
          />
          <CheckoutBottomAction
            animatedCtaArrowStyle={animatedCtaArrowStyle}
            canContinue={
              !podScope.scopedGroupBlocked &&
              isCheckoutContinueReady({
                step,
                selectedPayment,
                hasSelectedShippingQuote: Boolean(selectedQuote),
                hasContactIdentity: addressState.hasContactIdentity,
                isAddressComplete,
                isCurrentQuoteContext,
                isLoadingQuotes,
                isPickupStation: deliveryMethod === 'pickup_station',
                requiresShippingQuote,
              })
            }
            colors={colors}
            displayTotal={discountedCheckoutTotal(
              displayTotal,
              compatibleDiscount
            )}
            insetsBottom={insets.bottom}
            isProcessing={isProcessing}
            itemCount={items.length}
            onContinue={handleContinue}
            onPlaceOrder={handlePlaceOrder}
            selectedPayment={selectedPayment}
            prizeCheckout={!prizeSimulation && isPrizeOnlyCheckout(items)}
            prizeSimulation={Boolean(prizeSimulation)}
            step={step}
            total={discountedCheckoutTotal(total, compatibleDiscount)}
          />
        </AppKeyboardContainer>
      </SafeAreaView>
      <CheckoutOverlays
        redvaultReview={redvaultReview}
        closeRedvaultReview={closeRedvaultReview}
        colors={colors}
        isDark={isDark}
        shipping={shipping}
        watchedCity={watchedCity}
        watchedState={watchedState}
        crypto={crypto}
        clearCart={clearCart}
        isProcessing={isProcessing}
        removeClippedSubviews={Platform.OS === 'android'}
      />
    </AddressSuggestionsProvider>
  );
}
