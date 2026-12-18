import { toast } from '@/hooks/use-toast';
import { fetchWithCsrf } from '@/lib/api-client';
import type { CheckoutOrderItem } from '@/lib/checkout/build-order-items';
import { buildCheckoutBillingAddress } from '../build-checkout-billing-address';
import { captureCheckoutPaymentStarted } from '../capture-checkout-payment-started';
import { getCheckoutOrderErrorMessage } from '../checkout-order-error-message';
import type { CheckoutOrderSubmissionContext } from '../hooks/checkout-order-submission-types';
import { guardOxygenOrderSubmission } from '../hooks/guard-oxygen-order-submission';
import {
  normalizeOrderPaymentMethod,
} from '../pending-checkout-order';
import { oxygenPreviousPaymentUnresolved } from '../pending-checkout-oxygen-fence';
import type { MerchantData } from '@/hooks/merchant/types';
import type { ResumedOrder } from '../types';
import { continueCheckoutPayment } from './continue-checkout-payment';
import type { CheckoutPaymentOrder } from './submit-checkout-order';

/**
 * Reuses an already-created storefront order when the customer returns via `?orderId=`
 * with an empty local cart to pick another payment method.
 */
export async function submitResumedCheckoutOrder(
  context: CheckoutOrderSubmissionContext & { merchant: MerchantData },
  resumedOrder: ResumedOrder
): Promise<void> {
  const { account, cart, contact, delivery, merchant, navigation, order, payment, processing } =
    context;
  const { session: paymentSession } = payment;
  const paymentMethod = paymentSession.method;
  const { wallet, redvault } = paymentSession;

  if (!paymentMethod) {
    toast({
      title: 'Select Payment Method',
      description: 'Please select a payment method to continue.',
      variant: 'destructive',
    });
    processing.releaseSubmission();
    return;
  }

  if (paymentMethod === 'uba_redvault') {
    toast({
      title: 'Payment Unavailable',
      description:
        'Pay with UBA requires restarting checkout from your cart. Choose another payment method.',
      variant: 'destructive',
    });
    processing.releaseSubmission();
    return;
  }

  if (paymentMethod === 'oxygen') {
    const blocked = await guardOxygenOrderSubmission(context, merchant.id);
    if (blocked) return;
  }

  if (wallet.payWithWallet || wallet.amountUsed > 0) {
    toast({
      title: 'Wallet credit unavailable here',
      description:
        'Wallet credit cannot be applied when switching payment methods on an existing order. Add items to your cart or disable wallet credit to continue.',
      variant: 'destructive',
    });
    processing.releaseSubmission();
    return;
  }

  const trackingToken =
    resumedOrder.tracking_token || context.resumed.trackingToken || '';
  const customerEmail = resumedOrder.customer_email || contact.customerEmail;
  if (!trackingToken || !customerEmail) {
    toast({
      title: 'Unable to resume order',
      description:
        'Open this order from your order history or contact support.',
      variant: 'destructive',
    });
    processing.releaseSubmission();
    return;
  }

  const normalizedMethod = normalizeOrderPaymentMethod(paymentMethod);
  const trimmedBillingCompanyName =
    normalizedMethod === 'invoice'
      ? paymentSession.invoice?.companyName?.trim()
      : undefined;
  const response = await fetchWithCsrf('/api/orders/reuse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      order_id: resumedOrder.id,
      merchant_id: merchant.id,
      tracking_token: trackingToken,
      customer_email: customerEmail,
      payment_method: normalizedMethod,
      ...(normalizedMethod === 'invoice'
        ? {
            ...(trimmedBillingCompanyName
              ? { billing_company_name: trimmedBillingCompanyName }
              : {}),
            ...(paymentSession.invoice?.dueDays !== undefined
              ? { invoice_due_days: paymentSession.invoice.dueDays }
              : {}),
          }
        : {}),
    }),
  });

  if (!response.ok) {
    const errorData = (await response.json().catch(() => null)) as {
      code?: unknown;
      error?: unknown;
    } | null;
    const message =
      errorData?.code === 'oxygen_previous_payment_unresolved'
        ? oxygenPreviousPaymentUnresolved
        : getCheckoutOrderErrorMessage(errorData ?? {});
    toast({
      title: 'Checkout Failed',
      description: message,
      variant: 'destructive',
    });
    processing.releaseSubmission();
    return;
  }

  const payload = (await response.json().catch(() => null)) as {
    order?: CheckoutPaymentOrder;
  } | null;
  if (!payload?.order?.id) {
    toast({
      title: 'Checkout Failed',
      description: 'Could not resume this order. Please try again.',
      variant: 'destructive',
    });
    processing.releaseSubmission();
    return;
  }

  const reusedOrder = payload.order;
  const orderChargeCurrency =
    reusedOrder.currency || resumedOrder.currency || payment.currencyCode;
  const createdOrderNumber = reusedOrder.order_number || resumedOrder.short_id;
  const total = reusedOrder.total ?? resumedOrder.total;
  const [first, ...rest] = (resumedOrder.customer_name || '').split(' ');
  const firstName = contact.firstName || first || '';
  const lastName = contact.lastName || rest.join(' ') || '';
  const customerPhone = contact.customerPhone || resumedOrder.customer_phone;
  const billingAddress = buildCheckoutBillingAddress(
    delivery.newAddressStreet || resumedOrder.shipping_address.address,
    delivery.newAddressCity || resumedOrder.shipping_address.city,
    delivery.newAddressState || resumedOrder.shipping_address.state,
    delivery.merchantCountry
  );
  const orderItems: CheckoutOrderItem[] = resumedOrder.items.map((item) => ({
    product_id: item.product_id,
    name: item.product_name,
    quantity: item.quantity,
    price: item.price,
    value: item.price * item.quantity,
    variantAttributes: {},
    has_assurance: false,
    assurance_fee: 0,
  }));

  order.setOrderCreated(true);
  await continueCheckoutPayment({
    dispatch: {
      merchant,
      paymentMethod,
      total,
      currencyCode: orderChargeCurrency,
      firstName,
      lastName,
      customerEmail,
      customerPhone,
      billingAddress,
      checkoutFingerprint: '',
      checkoutCart: cart.checkoutCart,
      cart: cart.cart,
      orderItems,
      walletFundedTransfer: order.walletFundedTransfer,
      waitForResolvedStorefrontCustomerAuth:
        account.waitForResolvedCustomerAuth,
      setIsProcessing: processing.setIsProcessing,
      isOrderInFlightRef: processing.isOrderInFlightRef,
      setDvaData: order.setDvaData,
      setIsInitializingDva: order.setIsInitializingDva,
      setRedvaultStatus: redvault.setStatus,
      setPendingCryptoOrder: order.setPendingCryptoOrder,
      setShowCryptoSelector: order.setShowCryptoSelector,
      setCryptoPaymentData: order.setCryptoPaymentData,
      clearPendingCheckoutOrder: order.clearPending,
      clearCheckoutSession: order.clearCheckoutSession,
      clearCart: cart.clearCart,
      navigate: (path) => navigation.pushSuccessRoute(navigation.getHref(path)),
      redirect: (url) => window.location.assign(url),
      payForMeDetails: paymentSession.payForMe?.details ?? {
        name: '',
        contact: '',
        note: '',
      },
    },
    order: reusedOrder,
    wallet: null,
    amountDueToGateway: total,
    createdOrderNumber,
    orderChargeCurrency,
    checkoutFingerprint: '',
    paymentMethod,
    setWalletBalance: wallet.setBalance,
    capturePaymentStarted: (reference?: string) => {
      captureCheckoutPaymentStarted({
        currency: orderChargeCurrency,
        orderId: reusedOrder.id,
        orderNumber: createdOrderNumber,
        paymentMethod,
        reference,
        total,
      });
    },
    hasPaymentStarted: () => false,
    setInitializedReference: () => undefined,
    completeSignup: async () => undefined,
    releaseSubmission: processing.releaseSubmission,
  });
}
