import { router } from 'expo-router';
import type { MutableRefObject } from 'react';
import { toMoneyRouteParam } from '@/components/bnpl-checkout/bnpl-params.schema';
import { initializeGatewayAndRoute } from '@/components/checkout/checkout-payment-initialize';
import {
  CHECKOUT_MERCHANT_DOMAIN,
  CHECKOUT_MERCHANT_SLUG,
  type PendingCryptoOrder,
} from '@/components/checkout/checkout-screen.constants';
import { startWalletFundedBankTransferCheckout } from '@/components/checkout/checkout-wallet-funded-bank-transfer';
import { initializeKlumpAndRoute } from '@/components/checkout/initialize-klump-and-route';
import type { WalletTransferFallback } from '@/components/checkout/wallet-transfer-fallback';
import { preserveCartForResumedOrder } from '@/lib/scoped-order-cart-cleanup';
import { trackCheckoutPaymentStarted } from '@/services/analytics';
import { OrderError, type OrderResponse } from '@/services/orders';
import type { OrderDetails } from './OrderDetailsScreen.types';
import { getOrderPaymentResumeInfo } from './order-payment-resume-info';
import type { EvaluateWalletTransferHold } from './use-order-resume-wallet-policy';

export {
  getOrderPaymentResumeInfo,
  type OrderPaymentResumeInfo,
  type ResumableOrderPaymentMethod,
} from './order-payment-resume-info';

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export interface ResumeOrderPaymentParams {
  order: OrderDetails;
  fallbackEmail?: string | null;
  fallbackName?: string | null;
  fallbackPhone?: string | null;
  evaluateWalletTransferHold?: EvaluateWalletTransferHold;
  isOrderInFlight: MutableRefObject<boolean>;
  setIsProcessing: (value: boolean) => void;
  setPendingCryptoOrder: (value: PendingCryptoOrder | null) => void;
  setShowCryptoSelection: (value: boolean) => void;
}

export async function resumeOrderPayment({
  order,
  fallbackEmail,
  fallbackName,
  fallbackPhone,
  evaluateWalletTransferHold,
  isOrderInFlight,
  setIsProcessing,
  setPendingCryptoOrder,
  setShowCryptoSelection,
}: ResumeOrderPaymentParams): Promise<void> {
  const resumeInfo = getOrderPaymentResumeInfo(order);
  if (!resumeInfo) {
    throw new OrderError(
      'This order is no longer awaiting payment.',
      'ORDER_NOT_PAYABLE'
    );
  }

  const customerEmail =
    order.customer_email?.trim() || fallbackEmail?.trim() || '';
  const customerName =
    order.customer_name?.trim() ||
    order.shipping_address?.name?.trim() ||
    fallbackName?.trim() ||
    'Customer';
  const customerPhone =
    order.customer_phone?.trim() ||
    order.shipping_address?.phone?.trim() ||
    fallbackPhone?.trim() ||
    '';

  if (!customerEmail) {
    throw new OrderError(
      'Missing account email for this order. Please contact support to complete payment.',
      'VALIDATION_ERROR'
    );
  }

  const { method, payableAmount } = resumeInfo;
  const trackingToken = order.tracking_token?.trim() || undefined;
  const effectiveCurrency = order.currency?.trim() || 'NGN';
  const orderNumber =
    order.order_number?.trim() || order.id.slice(0, 8).toUpperCase();

  // Preserve unrelated items in the mobile cart when resuming an order whose
  // checkout cleanup scope is not tracked on this device (e.g. web/other-device
  // orders). Orders with a pending local checkout record keep their scope.
  preserveCartForResumedOrder(order.id);

  const orderResponse: OrderResponse = {
    order: {
      id: order.id,
      order_number: orderNumber,
      total: order.total,
      payment_status: order.payment_status,
      payment_method: method,
      currency: effectiveCurrency,
      shipping_status: order.shipping_status,
      created_at: order.created_at,
      ...(trackingToken ? { tracking_token: trackingToken } : {}),
    },
    wallet: null,
    amountDueToGateway: payableAmount,
  };

  if (method === 'credit_direct') {
    setIsProcessing(false);
    isOrderInFlight.current = false;
    router.push({
      pathname: '/bnpl-checkout',
      params: {
        orderId: order.id,
        gateway: method,
        amount: toMoneyRouteParam(payableAmount),
        ...(isNonNegativeFinite(order.total)
          ? { orderTotal: toMoneyRouteParam(order.total) }
          : {}),
        customerEmail,
        customerName,
        customerPhone,
        merchantSlug: CHECKOUT_MERCHANT_SLUG,
        ...(CHECKOUT_MERCHANT_DOMAIN
          ? { merchantDomain: CHECKOUT_MERCHANT_DOMAIN }
          : {}),
        ...(trackingToken ? { trackingToken } : {}),
        ...(isNonNegativeFinite(order.subtotal)
          ? { subtotal: toMoneyRouteParam(order.subtotal) }
          : {}),
        ...(isNonNegativeFinite(order.shipping_fee)
          ? { shipping: toMoneyRouteParam(order.shipping_fee) }
          : {}),
        ...(isNonNegativeFinite(order.tax_amount)
          ? { tax: toMoneyRouteParam(order.tax_amount) }
          : {}),
      },
    });
    return;
  }

  if (method === 'klump') {
    if (!customerPhone) {
      throw new OrderError(
        'A phone number is required to resume Klump checkout. Please contact support.',
        'VALIDATION_ERROR'
      );
    }
    await initializeKlumpAndRoute({
      customerEmail,
      customerName,
      customerPhone,
      orderId: order.id,
      payableAmount,
      setIsProcessing,
      trackingToken,
    });
    isOrderInFlight.current = false;
    return;
  }

  if (method === 'juicyway') {
    setPendingCryptoOrder({
      order: orderResponse.order,
      orderResponse,
      customerEmail,
      customerName,
      customerPhone,
      trackingToken,
    });
    setIsProcessing(false);
    isOrderInFlight.current = false;
    setShowCryptoSelection(true);
    return;
  }

  let walletTransferFallback: WalletTransferFallback | undefined;
  if (method === 'bank_transfer') {
    // Fail closed if no live PiggyVest/wallet hold evaluator was provided so
    // resuming an order can never bypass checkout's wallet transfer hold.
    const holdDecision = evaluateWalletTransferHold
      ? evaluateWalletTransferHold({ customerPhone, payableAmount })
      : { held: true };

    if (!holdDecision.held) {
      const walletFundedIntentId = await startWalletFundedBankTransferCheckout({
        attribution: {
          customerEmail,
          ...(customerPhone ? { customerPhone } : {}),
          currency: effectiveCurrency,
          ...(isNonNegativeFinite(order.subtotal)
            ? { subtotal: order.subtotal }
            : {}),
          ...(isNonNegativeFinite(order.shipping_fee)
            ? { shipping: order.shipping_fee }
            : {}),
          ...(isNonNegativeFinite(order.tax_amount)
            ? { tax: order.tax_amount }
            : {}),
        },
        isOrderInFlight,
        orderId: order.id,
        orderNumber,
        orderTotal: order.total,
        setIsProcessing,
        trackingToken,
      });
      if (walletFundedIntentId) {
        await trackCheckoutPaymentStarted({
          orderId: order.id,
          orderNumber,
          paymentMethod: 'bank_transfer',
          reference: walletFundedIntentId,
          value: order.total,
          currency: effectiveCurrency,
        });
        return;
      }
    } else {
      walletTransferFallback = holdDecision.walletTransferFallback;
    }
  }

  if (!customerPhone) {
    throw new OrderError(
      'A phone number is required to resume payment. Please contact support.',
      'VALIDATION_ERROR'
    );
  }

  await initializeGatewayAndRoute({
    customerEmail,
    customerName,
    customerPhone,
    orderId: order.id,
    orderNumber,
    orderResponse,
    selectedPayment: method,
    setIsProcessing,
    trackingToken,
    ...(walletTransferFallback ? { walletTransferFallback } : {}),
  });
  isOrderInFlight.current = false;
}
