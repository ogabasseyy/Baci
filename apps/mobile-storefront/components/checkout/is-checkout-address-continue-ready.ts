/** Continue is ready off the address step, gated per step. */
export function isCheckoutContinueReady({
  step,
  selectedPayment,
  ...address
}: {
  step: 'address' | 'payment' | 'review';
  selectedPayment: string | null;
  hasContactIdentity: boolean;
  hasSelectedShippingQuote: boolean;
  isAddressComplete: boolean;
  isCurrentQuoteContext: boolean;
  isLoadingQuotes: boolean;
  isPickupStation?: boolean;
  requiresShippingQuote: boolean;
}): boolean {
  if (step !== 'address') {
    return step !== 'payment' || selectedPayment !== null;
  }
  return isCheckoutAddressContinueReady(address);
}

export function isCheckoutScreenContinueReady({
  scopedGroupBlocked,
  step,
  selectedPayment,
  addressState,
}: {
  scopedGroupBlocked: boolean;
  step: 'address' | 'payment' | 'review';
  selectedPayment: string | null;
  addressState: {
    hasContactIdentity: boolean;
    isAddressComplete: boolean;
    shipping: {
      deliveryMethod: string;
      isCurrentQuoteContext: boolean;
      isLoadingQuotes: boolean;
      requiresShippingQuote: boolean;
      selectedQuote: unknown;
    };
  };
}): boolean {
  if (scopedGroupBlocked) return false;
  return isCheckoutContinueReady({
    step,
    selectedPayment,
    hasSelectedShippingQuote: Boolean(addressState.shipping.selectedQuote),
    hasContactIdentity: addressState.hasContactIdentity,
    isAddressComplete: addressState.isAddressComplete,
    isCurrentQuoteContext: addressState.shipping.isCurrentQuoteContext,
    isLoadingQuotes: addressState.shipping.isLoadingQuotes,
    isPickupStation: addressState.shipping.deliveryMethod === 'pickup_station',
    requiresShippingQuote: addressState.shipping.requiresShippingQuote,
  });
}

export function isCheckoutAddressContinueReady({
  hasContactIdentity,
  hasSelectedShippingQuote,
  isCurrentQuoteContext,
  isAddressComplete,
  isLoadingQuotes,
  isPickupStation = false,
  requiresShippingQuote,
}: {
  hasContactIdentity: boolean;
  hasSelectedShippingQuote: boolean;
  isAddressComplete: boolean;
  isCurrentQuoteContext: boolean;
  isLoadingQuotes: boolean;
  isPickupStation?: boolean;
  requiresShippingQuote: boolean;
}): boolean {
  if (!hasContactIdentity) return false;
  if (!isPickupStation && !isAddressComplete) return false;
  if (!requiresShippingQuote) return true;
  return !isLoadingQuotes && isCurrentQuoteContext && hasSelectedShippingQuote;
}
