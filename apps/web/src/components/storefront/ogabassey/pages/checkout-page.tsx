'use client';
import type React from 'react';
import { CheckoutReplay } from '@/components/analytics/checkout-replay';
import { useCart } from '@/hooks/cart';
import { useCurrency } from '@/hooks/use-currency';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import type { BrowserBankCardOffer } from '@/lib/checkout/get-browser-bank-card-offers';
import { hasStorefrontPriceNegotiation } from '@/lib/storefront-price-negotiation';
import { checkoutDeliveryFormFields } from './checkout/checkout-delivery-form-fields';
import { BankCardOfferOptionsContext } from './checkout/components/bank-card-offer-options-context';
import { CheckoutCartScreen } from './checkout/components/CheckoutCartScreen';
import { getCheckoutPageResumeFallback } from './checkout/components/get-checkout-page-resume-fallback';
import { getScopedCheckoutGroupGateFallback } from './checkout/components/ScopedCheckoutGroupGate';
import { deriveCheckoutScreenModel } from './checkout/derive-checkout-screen-model';
import { useBrowserBankCardOffer } from './checkout/hooks/use-browser-bank-card-offer';
import { useCheckoutAttemptSession } from './checkout/hooks/use-checkout-attempt-session';
import { useCheckoutDeliverySession } from './checkout/hooks/use-checkout-delivery-session';
import { useCheckoutFinancialSession } from './checkout/hooks/use-checkout-financial-session';
import { useCheckoutFormSession } from './checkout/hooks/use-checkout-form-session';
import { useCheckoutNavigation } from './checkout/hooks/use-checkout-navigation';
import { useCheckoutPaymentExecution } from './checkout/hooks/use-checkout-payment-execution';
import {
  useCheckoutPodCartSession,
  useCheckoutPodLifecycle,
} from './checkout/hooks/use-checkout-pod-lifecycle';
import { useCheckoutScrollTop } from './checkout/hooks/use-checkout-scroll-top';
import { useCheckoutUser } from './checkout/hooks/use-checkout-user';
import type { OxygenCheckoutSlots } from './checkout/oxygen-checkout-slots';
import { checkoutPaymentRails } from './checkout/payment-rail-availability';

export type { OxygenCheckoutSlots } from './checkout/oxygen-checkout-slots';
export const CheckoutPage: React.FC<
  OxygenCheckoutSlots & { bankCardOffers?: readonly BrowserBankCardOffer[] }
> = ({ bankCardOffers = [], ...oxygenSlots }) => {
  const cartState = useCart();
  const merchantContext = useMerchantSafe();
  const merchant = merchantContext?.merchant;
  const merchantCountry = (merchant?.country?.trim() || 'NG').toUpperCase();
  const { formatCurrencyAuto, currencySymbol, currencyCode } = useCurrency();
  const hasPriceNegotiation = hasStorefrontPriceNegotiation(merchant);
  const { searchParams, isHydrated, getHref, routerPush, pushSuccessRoute } =
    useCheckoutNavigation({
      basePath: merchantContext?.basePath,
      isCartHydrated: cartState.isHydrated,
      merchantSlug: merchant?.slug,
    });
  const podMasterEnabled =
    merchant?.feature_settings?.pay_on_delivery_enabled === true;
  const { podScope, cartModel } = useCheckoutPodCartSession({
    cart: cartState.cart,
    hasPriceNegotiation,
    sharedCartRef: cartState.sharedCartRef,
    groupParam: searchParams.get('group'),
    merchantId: merchant?.id,
    merchantSlug: merchant?.slug,
    podMasterEnabled,
    currencyCode,
  });
  const {
    checkoutCart,
    checkoutCartCatalogSubtotal,
    checkoutCartTotal,
    itemSubtotal,
    quoteItemsFingerprint,
    sharedCartRef: checkoutSharedCartRef,
  } = cartModel;
  const paymentRails = checkoutPaymentRails(merchant, currencyCode);
  const user = useCheckoutUser();
  const checkoutFormSession = useCheckoutFormSession({ isHydrated, user });
  const checkoutFormState = checkoutFormSession.form;
  const checkoutFlow = checkoutFormSession.flow;
  const checkoutForm = checkoutFormState.values;
  const checkoutAttempt = useCheckoutAttemptSession({
    searchParams,
    merchantId: merchant?.id,
    merchantSlug: merchant?.slug,
    merchantChargeCurrency: currencyCode,
    isHydrated,
    form: {
      setCheckoutFields: checkoutFormState.setFields,
      clearCheckoutSession: checkoutFormState.clear,
    },
    navigation: {
      setCurrentStep: checkoutFlow.setCurrentStep,
      setCompletedSteps: checkoutFlow.setCompletedSteps,
      routerPush,
      getHref,
    },
    funnel: { checkoutCart, checkoutCartTotal, itemSubtotal, currencyCode },
  });
  const {
    pendingCheckoutOrder,
    clearPendingCheckoutOrder,
    displayModel: checkoutDisplay,
    resumeOrderId,
    preferredGateway,
    isOrderInFlightRef,
    resumedOrder,
  } = checkoutAttempt;
  const giftWrappingCost =
    resumedOrder?.gift_wrapping_fee ??
    (Number(searchParams.get('giftWrappingCost')) || 0);
  const delivery = useCheckoutDeliverySession({
    ...checkoutDeliveryFormFields(checkoutForm),
    completedSteps: checkoutFlow.completedSteps,
    inferredLocation: checkoutFormState.inferredLocation,
    isHydrated,
    merchantId: merchant?.id,
    merchantCountry,
    merchantSlug: merchant?.slug,
    checkoutCart,
    checkoutCartCatalogSubtotal,
    quoteItemsFingerprint,
    currentStep: checkoutFlow.currentStep,
    setCurrentStep: checkoutFlow.setCurrentStep,
    setCheckoutField: checkoutFormState.setField,
    setCheckoutFields: checkoutFormState.setFields,
  });
  const { orderTotals, paymentSession, summaryAmounts } =
    useCheckoutFinancialSession({
      merchant,
      effectiveItemSubtotal: checkoutDisplay.effectiveItemSubtotal,
      effectiveCheckoutCartTotal: checkoutDisplay.effectiveCheckoutCartTotal,
      deliveryCost: delivery.cost,
      deliveryMethod: checkoutForm.deliveryMethod,
      giftWrappingCost,
      hasCheckoutCartItems: checkoutDisplay.hasCheckoutCartItems,
      recoverCart:
        isHydrated && cartState.sharedCartEnabled && checkoutCart.length === 0,
      resumedOrder: checkoutDisplay.summaryOrder,
      clearPendingCheckoutOrder,
      currencyCode,
      discountSubtotal: checkoutDisplay.effectiveCheckoutCartTotal,
      hasAuthenticatedUser: Boolean(user),
      isOrderInFlightRef,
      merchantSlug: merchant?.slug ?? undefined,
      pendingCheckoutOrder,
      walletSessionUserId: user?.id,
      resumeOrderId,
      preferredGateway,
    });
  const bankCards = useBrowserBankCardOffer({
    offers: bankCardOffers,
    isOrderInFlightRef,
    financial: { paymentSession, summaryAmounts },
    formatCurrency: formatCurrencyAuto,
    cart: checkoutCart,
    fees: [delivery.cost, orderTotals?.taxAmount ?? 0, giftWrappingCost],
    buyer: {
      pendingOrder: pendingCheckoutOrder,
      merchantId: merchant?.id,
      checkoutEmail: checkoutForm.customerEmail,
      accountEmail: user?.email,
      paystackAvailable: paymentRails.paystackCheckoutAvailable,
      currency: currencyCode,
    },
    available: Boolean(
      !checkoutSharedCartRef &&
        !resumeOrderId &&
        !paymentSession.discount.code &&
        !paymentSession.checkoutValues.useWalletCredit &&
        !checkoutCart.some((item) => item.negotiatedPrice !== undefined)
    ),
  });
  useCheckoutScrollTop();
  const podLifecycle = useCheckoutPodLifecycle({
    checkoutCart,
    clearCart: cartState.clearCart,
    currencyCode,
    destination: {
      deliveryMethod: delivery.method.selected,
      country: merchantCountry,
      state: delivery.address.isNewMode
        ? checkoutForm.newAddressState ||
          checkoutFormState.inferredLocation?.state
        : delivery.address.addresses.find(
            (addr) => addr.id === delivery.address.selectedId
          )?.state || checkoutForm.newAddressState,
    },
    discountAmount: paymentSession.checkoutValues.discountAmount,
    merchantId: merchant?.id,
    merchantSlug: merchant?.slug,
    podMasterEnabled,
    podScope,
    refreshSharedCart: cartState.refreshSharedCart,
    removeFromCart: cartState.removeFromCart,
    sharedCartEnabled: cartState.sharedCartEnabled,
  });
  const execution = useCheckoutPaymentExecution({
    identity: {
      merchantId: merchant?.id,
      merchantSlug: merchant?.slug ?? undefined,
      currencyCode,
    },
    form: {
      session: checkoutFormState,
      account: checkoutFormSession.account,
      user,
      openAuthModal: checkoutFormSession.auth.open,
    },
    cart: {
      cart: podScope.groupedCart,
      checkoutCart,
      checkoutCartTotal,
      clearCart: podLifecycle.clearCartForCheckout,
      removeFromCart: cartState.removeFromCart,
      sharedCartRef: checkoutSharedCartRef,
      sharedCartEnabled: cartState.sharedCartEnabled,
      selectedSharedCartLineIds: podLifecycle.selectedSharedCartLineIds,
      hasUnresolvedSharedCartSubset: podLifecycle.hasUnresolvedSharedCartSubset,
      scopedGroupBlocked: podScope.scopedGroupBlocked,
      clearCartForOrder: podLifecycle.clearCartForOrder,
      recordOrderCleanup: podLifecycle.recordOrderCleanup,
      refreshSharedCart: cartState.refreshSharedCart,
      sharedCartSyncStatus: cartState.syncStatus,
    },
    delivery: {
      session: delivery,
      merchantCountry,
      giftWrappingCost,
      effectiveItemSubtotal: checkoutDisplay.effectiveItemSubtotal,
      taxAmount: orderTotals?.taxAmount ?? 0,
    },
    merchant,
    navigation: { flow: checkoutFlow, pushSuccessRoute, getHref },
    payment: {
      session: bankCards.presentation.paymentSession,
      bankCardOffer: bankCards.offer ?? undefined,
      recoverSavedOffer: bankCards.recoverSavedOffer,
      bankTransferAvailable: paymentRails.bankTransferCheckoutAvailable,
      paystackAvailable: paymentRails.paystackCheckoutAvailable,
      korapayAvailable: paymentRails.korapayCheckoutAvailable,
      currencyCode,
    },
    attempt: checkoutAttempt,
  });
  const fallback =
    getCheckoutPageResumeFallback({
      checkoutAttempt,
      cartEmpty: checkoutCart.length === 0 && !podScope.scopedGroupBlocked,
      isHydrated,
      requestedOxygenId: searchParams.get('oxygenOrderId'),
      verifiedOxygenOrderId: oxygenSlots.verifiedOxygenOrderId,
      navigate: (path) => routerPush(getHref(path)),
    }) ??
    getScopedCheckoutGroupGateFallback({
      scopedGroupBlocked: podScope.scopedGroupBlocked,
      awaitingGroupResolution: podScope.awaitingGroupResolution,
      checkoutGroup: podScope.checkoutGroup,
      resumeOrderId: checkoutAttempt.resumeOrderId,
      oxygenOrderId: searchParams.get('oxygenOrderId'),
      onReturnToCart: () => routerPush(getHref('/cart')),
      onPayAllOnline: () => routerPush(getHref('/checkout')),
    });
  if (fallback) return fallback;
  const screenModel = deriveCheckoutScreenModel({
    sessions: {
      form: checkoutFormSession,
      attempt: checkoutAttempt,
      delivery,
      financial: bankCards.presentation,
      execution: {
        crypto: execution.crypto,
        dva: execution.dva,
        handlePlaceOrder: async () => {
          await bankCards.submit(execution.handlePlaceOrder);
        },
        walletFundedTransfer: execution.walletFundedTransfer,
      },
    },
    display: {
      checkoutDisplay,
      checkoutCart,
      isHydrated,
      sharedCartEnabled: cartState.sharedCartEnabled,
      sharedCartRef: checkoutSharedCartRef,
      checkoutGroupBanner: podScope.checkoutGroupBanner,
    },
    identity: {
      merchant,
      user,
      currencyCode,
      currencySymbol,
      merchantCountry,
      formatCurrencyAuto,
    },
    actions: { onReturnToCart: () => routerPush(getHref('/cart')) },
    availability: {
      oxygenAllowed: execution.oxygenAllowed,
      redvaultAvailable: execution.redvaultAvailable,
      ...podLifecycle.activePodAvailability,
    },
  });
  return (
    <BankCardOfferOptionsContext.Provider value={bankCards.model}>
      {merchant?.slug === 'ogabassey' &&
        checkoutFlow.currentStep === 'payment' &&
        !searchParams.has('orderId') &&
        !searchParams.has('oxygenOrderId') && <CheckoutReplay />}
      <CheckoutCartScreen
        model={{ ...screenModel, ...oxygenSlots }}
        order={resumedOrder}
        requestedId={searchParams.get('orderId')}
        verifiedOxygenOrderId={oxygenSlots.verifiedOxygenOrderId}
        requestedOxygenId={searchParams.get('oxygenOrderId')}
      />
    </BankCardOfferOptionsContext.Provider>
  );
};
