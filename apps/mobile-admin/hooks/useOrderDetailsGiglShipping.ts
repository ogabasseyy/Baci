import { isValidNigerianPhone, type Order } from '@baci/shared';
import type { ShipmentFlowGiglShipping } from '@/components/orders/ShipmentFlowGiglMethod';
import { useGiglSavedAddressPreview } from '@/hooks/orders/useGiglSavedAddressPreview';
import { useGiglSavedDeliveryAddress } from '@/hooks/orders/useGiglSavedDeliveryAddress';
import { useOrderGiglPreviewPrefetch } from '@/hooks/orders/useOrderGiglPreviewPrefetch';
import { useOrderGiglShipping } from '@/hooks/orders/useOrderGiglShipping';
import type { Merchant } from '@/hooks/useMerchant';
import { canEditOrderGiglAddress } from '@/lib/order-gigl-address-save-plan';
import { toCompleteOrderGiglReceiver } from '@/lib/order-gigl-shipping-state';
import { getOrderGiglShippingVisibility } from '@/lib/order-gigl-shipping-visibility';
import {
  getOrderGiglInitialAddress,
  type ShipmentCompletionMode,
} from '@/lib/order-shipment';

function hasExplicitForeignShippingCountry(shippingAddress: unknown) {
  if (
    !shippingAddress ||
    typeof shippingAddress !== 'object' ||
    Array.isArray(shippingAddress)
  ) {
    return false;
  }
  const address = shippingAddress as {
    country?: unknown;
    countryCode?: unknown;
    country_code?: unknown;
  };
  return [address.country, address.countryCode, address.country_code].some(
    (value) => {
      const normalized =
        typeof value === 'string' ? value.trim().toLowerCase() : '';
      return (
        Boolean(normalized) && !['ng', 'nga', 'nigeria'].includes(normalized)
      );
    }
  );
}

interface UseOrderDetailsGiglShippingParams {
  giglEligible: boolean;
  merchant: Merchant | null;
  order: (Order & { customer_id?: string | null }) | undefined;
  pendingShipmentMode: ShipmentCompletionMode;
  providerLabel: string | null;
  shipmentFlowStep: string;
  showShipmentFlow: boolean;
  /** The status sheet is the way into Ship Order, so it starts the prefetch. */
  showStatusModal?: boolean;
  userId?: string | null;
}

export function useOrderDetailsGiglShipping({
  giglEligible,
  merchant,
  order,
  pendingShipmentMode,
  providerLabel,
  shipmentFlowStep,
  showShipmentFlow,
  showStatusModal = false,
  userId,
}: UseOrderDetailsGiglShippingParams) {
  const {
    isMerchantOwner,
    isSavedMerchantWalletGiglOrder,
    providerBookingAvailable,
  } = getOrderGiglShippingVisibility({
    merchantOwnerId: merchant?.user_id,
    order,
    userId,
  });
  const walletFlowApplicable =
    isMerchantOwner &&
    giglEligible &&
    (!providerBookingAvailable || isSavedMerchantWalletGiglOrder);
  // Price GIG once the owner heads for Ship Order (status sheet or the sheet's
  // details step) so the Shipping step shows it at once. Merely viewing an
  // order never asks: every /api/orders request shares one small rate limit.
  const previewCacheScope = useOrderGiglPreviewPrefetch({
    enabled: walletFlowApplicable && (showStatusModal || showShipmentFlow),
    order,
    userId,
  });
  const initialAddress = order ? getOrderGiglInitialAddress(order) : undefined;
  const giglShippingState = useOrderGiglShipping({
    enabled:
      walletFlowApplicable && showShipmentFlow && shipmentFlowStep === 'method',
    initialAddress,
    orderId: order?.id ?? '',
    preview: pendingShipmentMode !== 'provider',
    previewCacheScope,
    storedOrder: order,
  });
  // Saved non-wallet provider quotes must hide the wallet panel entirely so
  // Book uses canUseProvider instead of a disabled wallet hook state.
  const { beginAddressEdit, selectAddressPlace } = giglShippingState;
  const {
    address: savedAddress,
    countryNeedsReview,
    hasError: savedAddressLookupFailed,
    isLoading: isLoadingSavedAddress,
  } = useGiglSavedDeliveryAddress({
    enabled: Boolean(
      walletFlowApplicable &&
        (showStatusModal || showShipmentFlow) &&
        canEditOrderGiglAddress(order) &&
        !initialAddress?.address?.trim() &&
        merchant?.id === order?.merchant_id
    ),
    customerId: order?.customer_id,
    merchantId: merchant?.id,
    userId,
  });
  // Legacy saved addresses often omit `phone`, while GIGL requires a contact
  // phone for pricing; initialAddress?.phone is used only as a fallback when
  // savedAddress.phone is missing and never overrides a saved recipient phone.
  const suggestedReceiver = savedAddress
    ? toCompleteOrderGiglReceiver({
        ...savedAddress,
        phone: savedAddress.phone?.trim() || initialAddress?.phone?.trim(),
      })
    : undefined;
  // State-only matches can still prefill the editor. Automatic pricing needs
  // explicit domestic country metadata or a local phone on the saved address
  // itself (never a fallback to the buyer/order phone), and must not run while
  // the stored order still carries an explicit foreign country. Preview never
  // mutates the order; confirmation saves the destination first.
  const previewReceiver =
    suggestedReceiver &&
    !hasExplicitForeignShippingCountry(order?.shipping_address) &&
    (!countryNeedsReview || isValidNigerianPhone(savedAddress?.phone ?? ''))
      ? suggestedReceiver
      : undefined;
  const savedPreview = useGiglSavedAddressPreview({
    // Before processing, leave all pricing to the regular quote flow.
    orderId: order?.shipping_status === 'processing' ? order.id : undefined,
    cacheScope: previewCacheScope,
    receiver: previewReceiver,
  });
  const editingSuggestedAddress =
    savedAddress && beginAddressEdit
      ? () => {
          beginAddressEdit();
          selectAddressPlace(savedAddress);
        }
      : undefined;
  const canShowSavedDestination =
    !giglShippingState.quote &&
    !giglShippingState.isEditingAddress &&
    !giglShippingState.addressDraft?.address?.trim();
  const suggestedQuote = canShowSavedDestination
    ? savedPreview?.quote
    : undefined;
  const waitingForSavedDestination =
    canShowSavedDestination &&
    (isLoadingSavedAddress || (previewReceiver && savedPreview?.isLoading));
  const savedAddressError =
    canShowSavedDestination && savedAddressLookupFailed
      ? 'Could not load the saved address. Enter the delivery address to continue.'
      : null;
  const savedPreviewError =
    canShowSavedDestination && savedPreview?.refreshFailed
      ? suggestedQuote
        ? 'Could not refresh the GIG price. Showing the previous estimate.'
        : 'Could not refresh the GIG price.'
      : null;
  const giglShipping: ShipmentFlowGiglShipping | undefined =
    walletFlowApplicable
      ? {
          ...giglShippingState,
          error:
            giglShippingState.error ?? savedPreviewError ?? savedAddressError,
          canEditPreviewAddress:
            canEditOrderGiglAddress(order) &&
            !giglShippingState.wallet?.boundChargeRecovery,
          ...(suggestedQuote && suggestedReceiver
            ? {
                addressDraft: suggestedReceiver,
                beginAddressEdit: editingSuggestedAddress,
                missingFields: [],
                quote: suggestedQuote,
                showsSavedAddressPreview: true,
                refreshSavedAddressQuote: savedPreview.refresh,
                isRefreshingSavedAddressQuote: savedPreview.isRefreshing,
                confirmSavedAddress: editingSuggestedAddress
                  ? () => {
                      editingSuggestedAddress();
                      return giglShippingState.saveAddressAndRequestQuote();
                    }
                  : undefined,
              }
            : waitingForSavedDestination
              ? {
                  state: 'loading' as const,
                  error: null,
                  missingFields: [],
                  waitingForSavedAddress: true,
                  ...(suggestedReceiver
                    ? {
                        addressDraft: suggestedReceiver,
                        showsSavedAddressPreview: true,
                      }
                    : {}),
                }
              : {}),
          useSavedAddress: editingSuggestedAddress,
        }
      : undefined;

  return {
    effectiveProviderLabel: giglShipping ? 'GIG Logistics' : providerLabel,
    giglShipping,
    isMerchantOwner,
    providerBookingAvailable,
  };
}
