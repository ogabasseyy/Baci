import {
  buildPayForMeShareMessage,
  buildPayForMeUrl,
  buildPayForMeWhatsAppUrl,
  isValidPayForMeToken,
} from '@baci/shared';
import { formatCurrency as formatCurrencyForCode } from '@/lib/currency';
import type { StorefrontOrderData as OrderData } from './fetch-storefront-order';

// Terminal payment states can never become payable: a cancelled, failed,
// or otherwise dead order must not offer payer instructions or a live
// DVA, even when an outstanding balance remains on the row.
const TERMINAL_PAY_FOR_ME_STATUSES = new Set([
  'abandoned',
  'cancelled',
  'canceled',
  'declined',
  'expired',
  'failed',
  'reversed',
]);

function isTerminalPayForMeStatus(status?: string | null): boolean {
  return (
    !!status && TERMINAL_PAY_FOR_ME_STATUSES.has(status.trim().toLowerCase())
  );
}

export interface PayerHandoff {
  isPayForMeUnpaid: boolean;
  payerAmountText: string;
  payerDetailsText: string | null;
  payerName: string;
  payerOutstandingBalance: number;
  payerPaymentUrl: string | null;
  payerWhatsAppUrl: string | null;
  payerTransferAccount: NonNullable<OrderData['virtual_account']> | null;
}

/**
 * Pay for Me handoff contract: builds the PII-safe shareable payment link
 * (`/pay-for-me/<opaque-token>`) so the friend can open it and choose to
 * Pay in Full or Pay in Installments without ever seeing requester email,
 * phone, or shipping address. Never embeds `tracking_token`.
 */
export function buildPayerHandoff({
  basePath,
  merchantCountry,
  merchantName,
  merchantSlug,
  order,
  origin,
  payForMeTokenParam,
  payerNameParam,
  type,
}: {
  basePath?: string | null;
  merchantCountry?: string | null;
  merchantName?: string | null;
  merchantSlug?: string | null;
  order: OrderData | null;
  origin?: string | null;
  payForMeTokenParam?: string | null;
  payerNameParam: string | null;
  type: string | null;
}): PayerHandoff {
  const isPayForMe = type === 'payforme';
  const payerName = payerNameParam || 'Friend';
  const payerOutstandingBalance = order
    ? Math.max(order.total - (order.amount_paid || 0), 0)
    : 0;
  const normalizedShippingStatus = order?.shipping_status?.trim().toLowerCase();
  const isShippingCancelled =
    normalizedShippingStatus === 'cancelled' ||
    normalizedShippingStatus === 'canceled';
  const resolvedPayForMeToken = isValidPayForMeToken(order?.pay_for_me_token)
    ? order.pay_for_me_token.trim()
    : isValidPayForMeToken(payForMeTokenParam) &&
        order?.payment_method?.trim().toLowerCase() === 'payforme'
      ? payForMeTokenParam.trim()
      : null;
  const isStoredPayForMeMethod =
    order?.payment_method?.trim().toLowerCase() === 'payforme' ||
    Boolean(order?.pay_for_me_token);
  const isPayForMeUnpaid =
    isPayForMe &&
    isStoredPayForMeMethod &&
    order?.payment_status !== 'paid' &&
    order?.payment_status !== 'bnpl_approved' &&
    order?.payment_status !== 'refunded' &&
    !isTerminalPayForMeStatus(order?.payment_status) &&
    !isShippingCancelled &&
    payerOutstandingBalance > 0;
  const payerDvaCompatible =
    !order?.currency || order.currency.trim().toUpperCase() === 'NGN';
  const payerTransferAccount =
    payerDvaCompatible &&
    order &&
    payerOutstandingBalance > 0 &&
    order.virtual_account?.account_number
      ? order.virtual_account
      : null;
  const payerAmountText = order
    ? formatCurrencyForCode(
        payerOutstandingBalance,
        merchantCountry,
        undefined,
        order.currency
      )
    : '';
  const payerPaymentUrl =
    isPayForMeUnpaid && resolvedPayForMeToken
      ? buildPayForMeUrl({
          token: resolvedPayForMeToken,
          origin,
          basePath,
          merchantSlug,
        })
      : null;
  const payerWhatsAppUrl =
    payerPaymentUrl && order
      ? buildPayForMeWhatsAppUrl(
          buildPayForMeShareMessage({
            amountText: payerAmountText,
            linkUrl: payerPaymentUrl,
            payerName: payerNameParam,
            requesterName: order.customer_name,
            storeName: merchantName,
          })
        )
      : null;
  const payerDetailsText =
    isPayForMeUnpaid && order
      ? payerPaymentUrl
        ? payerPaymentUrl
        : [
            `Payment for order ${order.order_number}: ${payerAmountText}`,
            ...(payerTransferAccount
              ? [
                  `Bank: ${payerTransferAccount.bank_name || 'See your order email'}`,
                  `Account name: ${payerTransferAccount.account_name || 'See your order email'}`,
                  `Account number: ${payerTransferAccount.account_number}`,
                ]
              : []),
          ].join('\n')
      : null;
  return {
    isPayForMeUnpaid,
    payerAmountText,
    payerDetailsText,
    payerName,
    payerOutstandingBalance,
    payerPaymentUrl,
    payerWhatsAppUrl,
    payerTransferAccount,
  };
}
