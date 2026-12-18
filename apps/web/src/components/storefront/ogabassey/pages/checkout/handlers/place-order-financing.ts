import { toast } from '@/hooks/use-toast';
import { toCreditDirectItems } from '@/lib/checkout/credit-direct-items';
import {
  type CreditDirectFailureDiagnostics,
  openCreditDirectCheckout,
} from '@/lib/credit-direct-client';
import { writeCreditDirectPopupMarker } from '../credit-direct-popup-return';
import { captureBnplPaymentFailed } from '../capture-bnpl-payment-failed';
import { captureBnplPaymentStarted } from '../capture-bnpl-payment-started';
import { captureCreditDirectInitFailed } from '../capture-credit-direct-init-failed';
import { captureCreditDirectClientCompletion } from '../credit-direct-client-completion';
import { persistCreditDirectPopupReference } from '../persist-credit-direct-popup-reference';
import type { CheckoutOrderItem } from '@/lib/checkout/build-order-items';
import type { LegacyPlacedOrder, PlaceOrderOptions } from './place-order-types';

export async function routePlaceOrderFinancing(
  opts: PlaceOrderOptions,
  merchant: NonNullable<PlaceOrderOptions['merchant']>,
  order: LegacyPlacedOrder,
  paymentAmount: number,
  _trackingParam: string,
  orderItems: CheckoutOrderItem[]
): Promise<boolean> {
  const {
    paymentMethod,
    cart,
    currency,
    total,
    resumedOrder,
    customerEmail,
    customerPhone,
    firstName,
    lastName,
    routerPush,
    getHref,
    setIsProcessing,
    isOrderInFlightRef,
  } = opts;
  if (paymentMethod === 'credit_direct') {
    // Weight the Credit Direct allocation by CANONICAL order-item prices
    // (negotiated applied, quiz vouchers 0), never the raw cart price — a
    // display price would finance a voucher item and under-allocate a paid
    // one. The resumed-order branch already carries persisted canonical prices.
    const items =
      cart.length > 0
        ? toCreditDirectItems(orderItems)
        : (resumedOrder?.items ?? []).map((item) => ({
            id: item.product_id,
            name: item.product_name,
            price: item.price,
            quantity: item.quantity,
          }));

    const attributionCurrency =
      order.currency ??
      (cart.length === 0 ? resumedOrder?.currency : undefined) ??
      currency;
    const attributionTotal =
      order.total ??
      (cart.length === 0 ? resumedOrder?.total : undefined) ??
      total;
    const attributionOrderNumber =
      order.order_number ??
      (cart.length === 0 ? resumedOrder?.short_id : undefined);
    let paymentStarted = false;
    let initializedReference: string | undefined;
    let failureDetails: CreditDirectFailureDiagnostics | undefined;

    await openCreditDirectCheckout({
      merchantSlug: merchant.slug || '',
      orderId: order.id,
      trackingToken: order.tracking_token ?? '',
      amount: paymentAmount,
      customerEmail,
      customerPhone,
      customerName: `${firstName} ${lastName}`.trim(),
      items,
      onSuccess: ({ checkoutTransactionId, sessionId }) => {
        const completionMarker = captureCreditDirectClientCompletion({
          orderId: order.id,
          checkoutTransactionId,
          customerEmail,
          sessionId,
          trackingToken: order.tracking_token,
        });
        const verificationQuery = new URLSearchParams({
          orderId: order.id,
          gateway: 'credit_direct',
          merchant_slug: merchant.slug || '',
        });
        verificationQuery.set(
          'creditDirectCompletion',
          completionMarker.transactionId
        );
        if (order.tracking_token) {
          verificationQuery.set('trackingToken', order.tracking_token);
        }
        if (customerEmail) {
          verificationQuery.set('email', customerEmail);
        }
        routerPush(getHref(`/checkout/bnpl?${verificationQuery.toString()}`));
      },
      onFailureDetails: (details) => {
        failureDetails = details;
      },
      onError: (error) => {
        console.error('Credit Direct error:', error);
        if (paymentStarted) {
          captureBnplPaymentFailed({
            currency: attributionCurrency,
            orderId: order.id,
            orderNumber: attributionOrderNumber,
            paymentMethod: 'credit_direct',
            reason: 'credit_direct_error',
            reference: initializedReference,
            value: attributionTotal,
          });
        } else {
          captureCreditDirectInitFailed({
            amount: paymentAmount,
            currency: attributionCurrency,
            merchantSlug: merchant.slug || '',
            orderId: order.id,
            orderNumber: attributionOrderNumber,
            reason: error,
            source: 'place_order_checkout',
            ...(failureDetails ?? {}),
          });
        }
        toast({
          title: 'Credit Direct Failed',
          description:
            error || 'Credit Direct checkout failed. Please try again.',
          variant: 'destructive',
        });
        setIsProcessing(false);
        isOrderInFlightRef.current = false;
      },
      onClose: () => {
        setIsProcessing(false);
        isOrderInFlightRef.current = false;
      },
      onPopup: async ({ checkoutTransactionId, sessionId }) => {
        initializedReference = checkoutTransactionId || sessionId;
        paymentStarted = true;
        captureBnplPaymentStarted({
          currency: attributionCurrency,
          orderId: order.id,
          orderNumber: attributionOrderNumber,
          paymentMethod: 'credit_direct',
          reference: initializedReference,
          value: attributionTotal,
        });
        writeCreditDirectPopupMarker(order.id, initializedReference);
        if (!checkoutTransactionId) {
          return;
        }
        try {
          await persistCreditDirectPopupReference(order, checkoutTransactionId);
        } catch (error) {
          console.error(
            'Failed to persist Credit Direct popup reference:',
            error instanceof Error ? error.message : error
          );
        }
      },
    });
    return true;
  }

  if (paymentMethod === 'credpal') {
    toast({
      title: 'CredPal Unavailable',
      description: 'CredPal payment is not available. Please select a different payment method.',
      variant: 'destructive',
    });
    setIsProcessing(false);
    isOrderInFlightRef.current = false;
    return true;
  }

  return false;
}
