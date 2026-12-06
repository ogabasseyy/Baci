import type { ProformaInvoiceDueDays } from '@baci/shared';
import { getAdTrackingData } from '@/lib/ad-tracking-cookies';
import type { CheckoutOrderItem } from '@/lib/checkout/build-order-items';
import { getForwardableSelectedQuoteId } from './get-forwardable-selected-quote-id';
import type { BankCardOfferSelection } from './preview-bank-card-offer';
import type { DeliveryMethod, SharedCartOrderBinding } from './types';

export interface CheckoutOrderRequestInput {
  merchantId: string;
  items: CheckoutOrderItem[];
  paymentMethod: string;
  billingCompanyName?: string;
  invoiceDueDays?: ProformaInvoiceDueDays;
  payForMeDetails?: { name: string; contact: string; note: string };
  bankCardOffer?: BankCardOfferSelection;
  acceptsMarketing: boolean;
  customer: { name: string; email: string; phone: string; userId?: string };
  money: {
    subtotal: number;
    shipping: number;
    tax: number;
    giftWrapping: number;
    discountAmount: number;
    discountCode?: string | null;
    useWalletCredit: boolean;
    walletAmount: number;
  };
  delivery: {
    method: DeliveryMethod;
    airportType: 'delivery' | 'pickup';
    quoteMatchesMethod: boolean;
    selectedQuoteId: string;
    merchantRateId: string | null;
    provider: string | null;
    address: {
      address: string;
      city: string;
      state: string;
      phone: string;
      countryCode: string;
      country: string;
    };
  };
  /** Prepared shared-cart binding; absent for legacy checkouts. */
  sharedCart?: SharedCartOrderBinding;
}

/** Client parity snapshot only: the order API recomputes authoritative money.
 * Keep fresh order and quote forwarding rules aligned with order reuse. */
export function buildCheckoutOrderRequest({
  merchantId,
  items,
  paymentMethod,
  billingCompanyName,
  invoiceDueDays,
  payForMeDetails,
  bankCardOffer,
  acceptsMarketing,
  customer,
  money,
  delivery,
  sharedCart,
}: CheckoutOrderRequestInput) {
  const expectedTotal = bankCardOffer
    ? bankCardOffer.payableKobo / 100
    : Math.max(
        0,
        money.subtotal +
          money.shipping +
          money.giftWrapping +
          money.tax -
          money.discountAmount
      );
  const trimmedBillingCompanyName =
    !bankCardOffer && paymentMethod === 'invoice'
      ? billingCompanyName?.trim() || ''
      : '';
  const invoiceDueDaysForOrder =
    !bankCardOffer &&
    paymentMethod === 'invoice' &&
    invoiceDueDays !== undefined
      ? invoiceDueDays
      : undefined;
  const payForMePayload =
    !bankCardOffer && paymentMethod === 'payforme' && payForMeDetails
      ? {
          ...(payForMeDetails.name.trim()
            ? { payer_name: payForMeDetails.name.trim() }
            : {}),
          ...(payForMeDetails.contact.trim()
            ? { payer_email: payForMeDetails.contact.trim() }
            : {}),
          ...(payForMeDetails.note.trim()
            ? { note: payForMeDetails.note.trim() }
            : {}),
        }
      : undefined;
  return {
    merchant_id: merchantId,
    customer_email: customer.email,
    customer_name: customer.name,
    customer_phone: customer.phone,
    ...(trimmedBillingCompanyName
      ? { billing_company_name: trimmedBillingCompanyName }
      : {}),
    ...(invoiceDueDaysForOrder !== undefined
      ? { invoice_due_days: invoiceDueDaysForOrder }
      : {}),
    ...(payForMePayload && Object.keys(payForMePayload).length > 0
      ? { pay_for_me: payForMePayload }
      : {}),
    items,
    subtotal: money.subtotal,
    shipping_fee: money.shipping,
    tax_amount: money.tax,
    tax_basis: 'exclusive' as const,
    gift_wrapping_fee: money.giftWrapping,
    expected_total: expectedTotal,
    client_total: expectedTotal,
    ...(money.discountCode ? { discount_code: money.discountCode } : {}),
    payment_method: bankCardOffer ? 'bank_card_offer' : paymentMethod,
    ...(bankCardOffer ? { bank_card_offer_id: bankCardOffer.id } : {}),
    payment_status: 'unpaid' as const,
    shipping_status: 'pending' as const,
    shipping_address: delivery.address,
    source: 'online_store' as const,
    ad_tracking: getAdTrackingData(),
    delivery_method: delivery.method,
    ...(delivery.method === 'airport' && !delivery.quoteMatchesMethod
      ? { airport_type: delivery.airportType }
      : {}),
    shipping_provider: delivery.provider,
    ...(delivery.merchantRateId
      ? { shipping_rate_id: delivery.merchantRateId }
      : {}),
    selected_quote_id:
      getForwardableSelectedQuoteId(
        delivery.method,
        delivery.selectedQuoteId,
        delivery.quoteMatchesMethod
      ) ?? null,
    use_wallet_credit: money.useWalletCredit,
    wallet_amount: money.walletAmount,
    user_id: customer.userId,
    accepts_marketing: acceptsMarketing,
    ...(sharedCart ? { shared_cart: sharedCart } : {}),
  };
}
