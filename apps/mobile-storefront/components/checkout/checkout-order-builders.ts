import {
  areLocationStateLabelsEquivalent,
  type ProformaInvoiceDueDays,
  parseMerchantRateQuoteId,
} from '@baci/shared/lib';
import {
  getPickupStationMode,
  isProviderStationPickupQuote,
} from '@/components/checkout/checkout-station-pickup';
import { isGiglGoFasterQuote } from '@/components/checkout/checkout-step-helpers';
import type {
  DeliveryMethod,
  ShippingQuote,
} from '@/components/checkout/types';
import { getCartItemEffectivePrice } from '@/lib/cart-pricing';
import type { MobileCheckoutOrderItemPayload } from '@/lib/checkout-order-idempotency';
import type { ShippingAddressInput } from '@/lib/validation';
import type { CartCheckoutBinding } from '@/schemas/cart-checkout-binding';
import type { CreateOrderRequest } from '@/services/orders';
import type { CartItem } from '@/stores/cart-store';
import type { MobilePayForMeDetails } from './use-pay-for-me-state';

export interface CheckoutSnapshot {
  assuranceFee: number;
  deliveryFee: number;
  subtotal: number;
  taxAmount: number;
  total: number;
}

interface BuildOrderRequestParams {
  address: ShippingAddressInput;
  billingCompanyName?: string;
  invoiceDueDays?: ProformaInvoiceDueDays;
  payForMeDetails?: MobilePayForMeDetails;
  customerEmail: string;
  customerName: string;
  customerPhone: string;
  deliveryMethod: DeliveryMethod;
  discountCode?: string | null;
  itemsSnapshot: CartItem[];
  paymentMethodForOrder: string;
  selectedQuote: ShippingQuote | undefined;
  shippingProvider: string | undefined;
  snapshot: CheckoutSnapshot;
  sharedCartBinding?: CartCheckoutBinding;
}

type CheckoutOrderRequest = Omit<CreateOrderRequest, 'items'> & {
  items: MobileCheckoutOrderItemPayload[];
};

function getMerchantRateId(
  selectedQuote: ShippingQuote | undefined
): string | undefined {
  if (selectedQuote?.provider !== 'MERCHANT') {
    return undefined;
  }

  return parseMerchantRateQuoteId(selectedQuote.id);
}

function calculateItemAssuranceFeeMinor(item: CartItem): number {
  if (!item.hasAssurance) return 0;
  const effectivePriceMinor = Math.round(getCartItemEffectivePrice(item) * 100);
  return Math.round(
    effectivePriceMinor * item.quantity * (item.assuranceRate ?? 0.05)
  );
}

export function createCheckoutSnapshot(
  itemsSnapshot: CartItem[],
  deliveryFee: number,
  taxAmount: number
): CheckoutSnapshot {
  const subtotalMinor = itemsSnapshot.reduce((total, item) => {
    const effectivePriceMinor = Math.round(
      getCartItemEffectivePrice(item) * 100
    );
    return total + effectivePriceMinor * item.quantity;
  }, 0);
  const assuranceFeeMinor = itemsSnapshot.reduce(
    (sum, item) => sum + calculateItemAssuranceFeeMinor(item),
    0
  );
  const subtotal = subtotalMinor / 100;
  const assuranceFee = assuranceFeeMinor / 100;
  return {
    assuranceFee,
    deliveryFee,
    subtotal,
    taxAmount,
    total:
      Math.round(
        subtotalMinor +
          assuranceFeeMinor +
          Math.round(deliveryFee * 100) +
          Math.round(taxAmount * 100)
      ) / 100,
  };
}

export function calculateCheckoutAssuranceFee(itemsSnapshot: CartItem[]) {
  return (
    itemsSnapshot.reduce(
      (sum, item) => sum + calculateItemAssuranceFeeMinor(item),
      0
    ) / 100
  );
}

export function buildOrderShippingAddress(
  address: ShippingAddressInput,
  deliveryMethod: DeliveryMethod,
  selectedQuote?: ShippingQuote
): ShippingAddressInput {
  const quotedState = selectedQuote?.receiverState;
  const deliveryAddress =
    quotedState &&
    areLocationStateLabelsEquivalent(quotedState.requested, address.state)
      ? { ...address, state: quotedState.quoted }
      : address;
  if (deliveryMethod === 'pickup_station') {
    if (isProviderStationPickupQuote(selectedQuote)) {
      return {
        ...deliveryAddress,
        // The selected quote carries station booking metadata separately.
        // Replacing the receiver street with its display address breaks validation.
        address: selectedQuote.receiverAddress ?? address.address,
      };
    }

    return deliveryAddress;
  }

  if (deliveryMethod === 'airport') {
    return {
      ...deliveryAddress,
      address: address.address || 'Airport Delivery (Outside Lagos)',
    };
  }

  return deliveryAddress;
}

export function mapCartItemsToOrderItems(
  itemsSnapshot: CartItem[],
  sharedCartBinding?: CartCheckoutBinding
): MobileCheckoutOrderItemPayload[] {
  return itemsSnapshot.map((item) => {
    const effectivePrice = getCartItemEffectivePrice(item);
    return {
      id: item.product_id,
      // Canonical line identity: display items carry the server line id.
      ...(sharedCartBinding ? { cart_line_id: item.id } : {}),
      product_id: item.product_id,
      name: item.name,
      quantity: item.quantity,
      price: effectivePrice,
      condition: item.condition,
      image_url: item.image_url,
      variant_id: item.variant_id,
      offer_id: item.offer_id,
      variant_name: item.variant_name,
      variant_attributes: item.variant_attributes,
      has_assurance: item.hasAssurance || false,
      assurance_fee: calculateItemAssuranceFeeMinor(item) / 100,
      // Quiz prize voucher lines: /api/orders verifies the signed token and
      // compares `condition` against the value baked into it — dropping these
      // here silently broke mobile prize redemption at checkout.
      ...(item.voucher_token !== undefined
        ? { voucher_token: item.voucher_token }
        : {}),
      ...(item.voucher_award_id !== undefined
        ? { voucher_award_id: item.voucher_award_id }
        : {}),
    };
  });
}

export function buildCheckoutOrderRequest({
  address,
  billingCompanyName,
  invoiceDueDays,
  payForMeDetails,
  customerEmail,
  customerName,
  customerPhone,
  deliveryMethod,
  discountCode,
  itemsSnapshot,
  paymentMethodForOrder,
  selectedQuote,
  shippingProvider,
  snapshot,
  sharedCartBinding,
}: BuildOrderRequestParams): CheckoutOrderRequest {
  const isMerchantRateQuote = selectedQuote?.provider === 'MERCHANT';
  const merchantRateId = getMerchantRateId(selectedQuote);
  if (isMerchantRateQuote && !merchantRateId) {
    throw new Error(
      'The selected merchant delivery option is invalid. Please refresh shipping options.'
    );
  }
  const canUseCarrierQuote =
    !isMerchantRateQuote &&
    selectedQuote?.id != null &&
    ((deliveryMethod === 'door' &&
      !isProviderStationPickupQuote(selectedQuote)) ||
      (deliveryMethod === 'airport' && isGiglGoFasterQuote(selectedQuote)) ||
      (deliveryMethod === 'pickup_station' &&
        isProviderStationPickupQuote(selectedQuote)));

  const isMerchantOfficePickup =
    deliveryMethod === 'pickup_station' &&
    !isMerchantRateQuote &&
    !canUseCarrierQuote &&
    getPickupStationMode({
      city: address.city ?? '',
      deliveryMethod,
      state: address.state ?? '',
      stationPickupQuote: selectedQuote,
    }).usesMerchantPickup;

  const trimmedBillingCompanyName =
    paymentMethodForOrder === 'invoice' ? billingCompanyName?.trim() || '' : '';
  const invoiceDueDaysForOrder =
    paymentMethodForOrder === 'invoice' && invoiceDueDays !== undefined
      ? invoiceDueDays
      : undefined;
  const trimmedPayForMe =
    paymentMethodForOrder === 'payforme' && payForMeDetails
      ? {
          ...(payForMeDetails.name.trim()
            ? { payer_name: payForMeDetails.name.trim() }
            : {}),
          ...(payForMeDetails.email.trim()
            ? { payer_email: payForMeDetails.email.trim() }
            : {}),
          ...(payForMeDetails.note.trim()
            ? { note: payForMeDetails.note.trim() }
            : {}),
        }
      : undefined;
  const hasPayForMeMetadata =
    trimmedPayForMe && Object.keys(trimmedPayForMe).length > 0;

  return {
    customer_email: customerEmail,
    customer_name: customerName,
    customer_phone: customerPhone,
    ...(trimmedBillingCompanyName
      ? { billing_company_name: trimmedBillingCompanyName }
      : {}),
    ...(invoiceDueDaysForOrder !== undefined
      ? { invoice_due_days: invoiceDueDaysForOrder }
      : {}),
    ...(hasPayForMeMetadata ? { pay_for_me: trimmedPayForMe } : {}),
    items: mapCartItemsToOrderItems(itemsSnapshot, sharedCartBinding),
    ...(sharedCartBinding ? { shared_cart: sharedCartBinding } : {}),
    subtotal: snapshot.subtotal,
    shipping_fee: snapshot.deliveryFee,
    tax_amount: snapshot.taxAmount,
    delivery_method: isMerchantOfficePickup ? 'pickup' : deliveryMethod,
    ...(deliveryMethod === 'airport' && !isGiglGoFasterQuote(selectedQuote)
      ? { airport_type: 'delivery' as const }
      : {}),
    selected_quote_id:
      selectedQuote && canUseCarrierQuote
        ? String(selectedQuote.id)
        : undefined,
    ...(merchantRateId ? { shipping_rate_id: merchantRateId } : {}),
    shipping_provider: isMerchantRateQuote ? undefined : shippingProvider,
    payment_method: paymentMethodForOrder,
    shipping_address: buildOrderShippingAddress(
      address,
      deliveryMethod,
      canUseCarrierQuote ? selectedQuote : undefined
    ),
    // Intentionally omit expected_total/client_total here: the web order API
    // derives and validates the final payable total at the tax boundary.
    source: 'mobile_app',
    // Only the trusted code string; the route recomputes + validates the amount.
    ...(discountCode ? { discount_code: discountCode } : {}),
  };
}
