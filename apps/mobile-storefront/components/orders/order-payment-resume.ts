import { computeOrderNetPayable } from '@baci/shared/lib';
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
import type { PaymentSettings } from '@/hooks/useMerchantPaymentSettings';
import {
  type CustomerOrderStatusKey,
  getCustomerOrderStatusKey,
} from '@/lib/customer-order-status';
import { trackCheckoutPaymentStarted } from '@/services/analytics';
import { OrderError, type OrderResponse } from '@/services/orders';
import type { OrderDetails } from './OrderDetailsScreen.types';

export type ResumableOrderPaymentMethod =
  | 'bank_transfer'
  | 'credpal'
  | 'credit_direct'
  | 'juicyway'
  | 'klump'
  | 'korapay'
  | 'paystack';

const RESUMABLE_METHODS = new Set<string>([
  'bank_transfer',
  'credpal',
  'credit_direct',
  'juicyway',
  'klump',
  'korapay',
  'paystack',
]);

export interface OrderPaymentResumeInfo {
  method: ResumableOrderPaymentMethod;
  statusKey: Extract<
    CustomerOrderStatusKey,
    'awaiting_payment' | 'payment_failed'
  >;
  payableAmount: number;
  title: string;
  description: string;
  buttonLabel: string;
}

function isResumablePaymentMethod(
  method: string | null | undefined
): method is ResumableOrderPaymentMethod {
  return Boolean(method && RESUMABLE_METHODS.has(method));
}

function normalizeMethod(method: string | null | undefined): string {
  return method?.trim().toLowerCase() ?? '';
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function getMethodResumeCopy(
  method: ResumableOrderPaymentMethod,
  isFailed: boolean
): Pick<OrderPaymentResumeInfo, 'title' | 'description' | 'buttonLabel'> {
  const title = isFailed ? 'Retry your payment' : 'Complete your payment';

  switch (method) {
    case 'credit_direct':
      return {
        title,
        description: isFailed
          ? 'Your Credit Direct checkout did not complete. Continue below to try again and confirm this order.'
          : 'Continue your Credit Direct installment checkout to confirm this order. Processing starts once approved.',
        buttonLabel: isFailed
          ? 'Retry Credit Direct Payment'
          : 'Continue Credit Direct Payment',
      };
    case 'credpal':
      return {
        title,
        description: isFailed
          ? 'Your CredPal checkout did not complete. Continue below to try again and confirm this order.'
          : 'Continue your CredPal Buy Now, Pay Later checkout to confirm this order.',
        buttonLabel: isFailed
          ? 'Retry CredPal Payment'
          : 'Continue CredPal Payment',
      };
    case 'klump':
      return {
        title,
        description: isFailed
          ? 'Your Klump checkout did not complete. Continue below to try again and confirm this order.'
          : 'Continue your Klump installment checkout to confirm this order.',
        buttonLabel: isFailed
          ? 'Retry Klump Payment'
          : 'Continue Klump Payment',
      };
    case 'bank_transfer':
      return {
        title,
        description: isFailed
          ? 'Your bank transfer was not completed. Open your transfer account details to pay and confirm this order.'
          : 'View your bank transfer account details and complete payment to confirm this order.',
        buttonLabel: isFailed
          ? 'Retry Bank Transfer'
          : 'View Transfer Details & Pay',
      };
    case 'juicyway':
      return {
        title,
        description: isFailed
          ? 'Your crypto payment did not complete. Choose your stablecoin network to try again.'
          : 'Choose your stablecoin network and complete crypto payment to confirm this order.',
        buttonLabel: isFailed ? 'Retry Crypto Payment' : 'Pay with Crypto',
      };
    case 'paystack':
    case 'korapay':
      return {
        title,
        description: isFailed
          ? 'Your payment did not go through. Retry online payment to confirm this order.'
          : 'Complete your online payment to confirm this order and begin processing.',
        buttonLabel: isFailed ? 'Retry Payment' : 'Pay Now',
      };
  }
}

export function getOrderPaymentResumeInfo(
  order: Pick<
    OrderDetails,
    | 'id'
    | 'total'
    | 'amount_paid'
    | 'wallet_amount_used'
    | 'payment_method'
    | 'payment_status'
    | 'shipping_status'
    | 'cancelled_at'
  >
): OrderPaymentResumeInfo | null {
  if (!order.id?.trim() || order.cancelled_at) {
    return null;
  }

  const normalizedMethod = normalizeMethod(order.payment_method);
  if (!isResumablePaymentMethod(normalizedMethod)) {
    return null;
  }

  const statusKey = getCustomerOrderStatusKey(order.shipping_status, {
    paymentStatus: order.payment_status,
    paymentMethod: normalizedMethod,
  });

  if (statusKey !== 'awaiting_payment' && statusKey !== 'payment_failed') {
    return null;
  }

  const payableAmount = computeOrderNetPayable({
    total: order.total,
    amountPaid: order.amount_paid ?? 0,
    walletAmountUsed: order.wallet_amount_used ?? 0,
    paymentStatus: order.payment_status,
  });

  if (!Number.isFinite(payableAmount) || payableAmount <= 0) {
    return null;
  }

  return {
    method: normalizedMethod,
    statusKey,
    payableAmount,
    ...getMethodResumeCopy(normalizedMethod, statusKey === 'payment_failed'),
  };
}

export interface ResumeOrderPaymentParams {
  order: OrderDetails;
  fallbackEmail?: string | null;
  fallbackName?: string | null;
  fallbackPhone?: string | null;
  paymentSettings?: PaymentSettings | null;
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
  paymentSettings,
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

  if (method === 'credit_direct' || method === 'credpal') {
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

  if (method === 'bank_transfer') {
    const walletOrderAutoDebitEnabled = Boolean(
      paymentSettings?.paystack_enabled &&
        paymentSettings.wallet_paystack_dva_enabled &&
        paymentSettings.wallet_order_auto_debit_enabled
    );
    if (walletOrderAutoDebitEnabled) {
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
  });
  isOrderInFlight.current = false;
}
