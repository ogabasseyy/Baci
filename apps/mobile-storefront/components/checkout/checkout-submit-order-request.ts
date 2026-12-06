import type { ProformaInvoiceDueDays } from '@baci/shared/lib';
import type {
  DeliveryMethod,
  ShippingQuote,
} from '@/components/checkout/types';
import type { ShippingAddressInput } from '@/lib/validation';
import {
  buildSavingsOrderFields,
  buildWalletOrderFields,
  type SavingsSelection,
  type WalletSelection,
} from '@/lib/wallet-payment-helpers';
import type { CartCheckoutBinding } from '@/schemas/cart-checkout-binding';
import type { CreateOrderRequest } from '@/services/orders';
import type { CartItem } from '@/stores/cart-store';
import {
  buildCheckoutOrderRequest,
  type CheckoutSnapshot,
} from './checkout-order-builders';
import type { MobilePayForMeDetails } from './use-pay-for-me-state';

export type CheckoutSubmitOrderRequestInput = {
  address: ShippingAddressInput;
  appliedDiscountCode?: string | null;
  billingCompanyName?: string;
  invoiceDueDays?: ProformaInvoiceDueDays;
  payForMeDetails?: MobilePayForMeDetails;
  customerEmail: string;
  customerName: string;
  customerPhone: string;
  deliveryMethod: DeliveryMethod;
  itemsSnapshot: CartItem[];
  liveSavingsSelection: SavingsSelection | undefined;
  liveWalletSelection: WalletSelection | undefined;
  paymentMethodForOrder: string;
  selectedQuote: ShippingQuote | undefined;
  shippingProvider: string | undefined;
  snapshot: CheckoutSnapshot;
  sharedCartBinding?: CartCheckoutBinding;
};

export function resolveEffectiveSavingsSelection(
  liveSavingsSelection: SavingsSelection | undefined,
  appliedDiscountCode?: string | null
): SavingsSelection | undefined {
  return appliedDiscountCode ? undefined : liveSavingsSelection;
}

export function buildCheckoutSubmitOrderRequest({
  address,
  appliedDiscountCode,
  billingCompanyName,
  invoiceDueDays,
  payForMeDetails,
  customerEmail,
  customerName,
  customerPhone,
  deliveryMethod,
  itemsSnapshot,
  liveSavingsSelection,
  liveWalletSelection,
  paymentMethodForOrder,
  selectedQuote,
  shippingProvider,
  snapshot,
  sharedCartBinding,
}: CheckoutSubmitOrderRequestInput): {
  creditFields: Record<string, unknown>;
  orderRequest: CreateOrderRequest;
} {
  // The credit fields are returned separately so the submit rollback path
  // can re-freeze them if finalization emptied the cart before failing.
  const creditFields: Record<string, unknown> = {
    ...buildSavingsOrderFields(
      resolveEffectiveSavingsSelection(
        liveSavingsSelection,
        appliedDiscountCode
      )
    ),
    ...buildWalletOrderFields(liveWalletSelection),
  };
  return {
    creditFields,
    orderRequest: {
      ...buildCheckoutOrderRequest({
        address,
        billingCompanyName,
        invoiceDueDays,
        payForMeDetails,
        customerEmail,
        customerName,
        customerPhone,
        deliveryMethod,
        discountCode: appliedDiscountCode,
        itemsSnapshot,
        paymentMethodForOrder,
        selectedQuote,
        shippingProvider,
        snapshot,
        sharedCartBinding,
      }),
      ...creditFields,
    },
  };
}
