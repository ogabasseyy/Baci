import { computeOrderNetPayable } from '@baci/shared/lib';
import {
  type CustomerOrderStatusKey,
  getCustomerOrderStatusKey,
} from '@/lib/customer-order-status';
import type { OrderDetails } from './OrderDetailsScreen.types';

export type ResumableOrderPaymentMethod =
  | 'bank_transfer'
  | 'credit_direct'
  | 'juicyway'
  | 'klump'
  | 'korapay'
  | 'paystack';

const RESUMABLE_METHODS = new Set<string>([
  'bank_transfer',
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
