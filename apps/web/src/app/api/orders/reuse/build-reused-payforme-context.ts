import {
  type ReceiptOrder,
  selectPreferredOrderPaymentAccount,
} from '@baci/shared';
import { mapTrackingPaymentAccounts } from '@/app/api/storefront/orders/[id]/map-tracking-payment-accounts';
import { buildOrderTrackingLink } from '@/lib/build-order-tracking-link';
import type {
  ImmediateNotificationMerchant,
  ImmediateOrderNotificationContext,
} from '@/lib/immediate-order/notification-context';
import {
  getOrderItemDisplayName,
  type OrderCreateItem,
  roundCurrency,
  toFiniteNumber,
} from '@/lib/immediate-order/order-item-primitives';
import { resolveImmediateOrderEmail } from '@/lib/resolve-immediate-order-email';
import type { createClient } from '@/lib/supabase/server';
import type { OrderCreateInput } from '@/schemas/orders';

export const MERCHANT_REUSE_NOTIFICATION_COLUMNS =
  'id, phone, business_name, business_address, slug, support_email, email_sender_name, email, tax_identification_number, cac_rc_number, vat_registration_status, vat_rate, registered_address, support_phone, logo_url, legal_entity_name, bank_code, bank_account_number, bank_name, bank_account_name, payout_currency, country';

export interface TrackingPayformeOrderRow {
  id: string;
  order_number?: string | null;
  created_at?: string | null;
  currency?: string | null;
  subtotal?: number | string | null;
  shipping_cost?: number | string | null;
  discount_amount?: number | string | null;
  tax_amount?: number | string | null;
  total?: number | string | null;
  amount_paid?: number | string | null;
  wallet_ledger_used?: number | string | null;
  savings_ledger_used?: number | string | null;
  payment_status?: string | null;
  payment_due_date?: string | null;
  customer_name?: string | null;
  customer_email?: string | null;
  customer_phone?: string | null;
  shipping_address?: unknown;
  items?: unknown;
  payment_accounts?: unknown;
}

export type ReusedPayformeMerchantRow = ImmediateNotificationMerchant & {
  phone?: string | null;
  payout_currency?: string | null;
};

export interface BuiltReusedPayformeContext {
  notificationCtx: ImmediateOrderNotificationContext;
  existingVirtualAccount: ReceiptOrder['virtual_account'];
  orderNum: string;
  customerName: string;
  orderTotal: number;
  orderCurrency: string;
  paymentStatus: string;
  amountDueToGateway: number;
}

export function asTrimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function normalizeReuseShippingAddress(
  rawAddress: unknown
): NonNullable<OrderCreateInput['shipping_address']> {
  const record =
    rawAddress && typeof rawAddress === 'object' && !Array.isArray(rawAddress)
      ? (rawAddress as Record<string, unknown>)
      : {};

  return {
    address:
      asTrimmedString(record.address) ??
      asTrimmedString(record.address_line1) ??
      '',
    city: asTrimmedString(record.city) ?? '',
    state: asTrimmedString(record.state) ?? '',
    country: asTrimmedString(record.country),
    countryCode: asTrimmedString(record.countryCode ?? record.country_code),
    postalCode: asTrimmedString(record.postalCode ?? record.postal_code),
  };
}

function normalizeReuseEmailItems(rawItems: unknown) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item)
    )
    .map((item) => ({
      name: getOrderItemDisplayName(item as unknown as OrderCreateItem),
      quantity: Math.max(1, toFiniteNumber(item.quantity) ?? 1),
      price: Math.max(0, toFiniteNumber(item.price) ?? 0),
    }));
}

export function toReceiptVirtualAccount(
  paymentAccounts: unknown,
  fallbackAccountName: string
): ReceiptOrder['virtual_account'] {
  const preferred = selectPreferredOrderPaymentAccount(
    mapTrackingPaymentAccounts(paymentAccounts),
    new Date()
  );
  if (!preferred) return null;
  return {
    account_name: preferred.account_name || fallbackAccountName,
    account_number: preferred.account_number,
    bank_name: preferred.bank_name || 'Bank Transfer',
  };
}

export function buildReusedPayformeNotificationContext(input: {
  supabase: ReturnType<typeof createClient>;
  merchant: ReusedPayformeMerchantRow;
  merchantId: string;
  order: Record<string, unknown> & { id: string };
  trackedOrder: TrackingPayformeOrderRow;
  customerEmail: string;
  trackingToken: string;
}): BuiltReusedPayformeContext {
  const {
    supabase,
    merchant,
    merchantId,
    order,
    trackedOrder,
    customerEmail,
    trackingToken,
  } = input;

  const customerName =
    asTrimmedString(trackedOrder.customer_name) ??
    asTrimmedString(order.customer_name) ??
    'Customer';
  const customerPhone =
    asTrimmedString(trackedOrder.customer_phone) ??
    asTrimmedString(order.customer_phone) ??
    '';
  const resolvedEmail =
    asTrimmedString(trackedOrder.customer_email) ?? customerEmail;
  const orderTotal = Math.max(
    0,
    toFiniteNumber(trackedOrder.total) ?? toFiniteNumber(order.total) ?? 0
  );
  const orderSubtotal = Math.max(
    0,
    toFiniteNumber(trackedOrder.subtotal) ?? orderTotal
  );
  const orderShippingFee = Math.max(
    0,
    toFiniteNumber(trackedOrder.shipping_cost) ?? 0
  );
  const walletAmountUsed = Math.max(
    0,
    toFiniteNumber(trackedOrder.wallet_ledger_used) ?? 0
  );
  const savingsAmountUsed = Math.max(
    0,
    toFiniteNumber(trackedOrder.savings_ledger_used) ?? 0
  );
  const creditedPaid = Math.max(
    toFiniteNumber(trackedOrder.amount_paid) ?? 0,
    walletAmountUsed + savingsAmountUsed
  );
  const amountDueToGateway = Math.max(
    0,
    roundCurrency(orderTotal - creditedPaid)
  );
  const orderCurrency =
    asTrimmedString(trackedOrder.currency) ??
    asTrimmedString(order.currency) ??
    merchant.payout_currency ??
    'NGN';
  const orderNum =
    asTrimmedString(trackedOrder.order_number) ??
    asTrimmedString(order.order_number) ??
    order.id.slice(0, 8).toUpperCase();
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'usebaci.com';
  const merchantUrl = `https://${merchant.slug}.${rootDomain}`;
  const paymentLink = buildOrderTrackingLink(
    merchantUrl,
    { id: order.id, tracking_token: trackingToken },
    resolvedEmail
  );
  const shippingAddress = normalizeReuseShippingAddress(
    trackedOrder.shipping_address
  );
  const emailData = {
    orderNumber: orderNum,
    customerName,
    items: normalizeReuseEmailItems(trackedOrder.items),
    subtotal: orderSubtotal,
    shippingFee: orderShippingFee,
    total: orderTotal,
    currency: orderCurrency,
    shippingAddress: {
      address: shippingAddress.address,
      city: shippingAddress.city ?? '',
      state: shippingAddress.state ?? '',
      phone: customerPhone,
    },
    merchantName: merchant.business_name,
    merchantUrl,
    merchantTin: merchant.tax_identification_number ?? undefined,
    merchantRcNumber: merchant.cac_rc_number ?? undefined,
    paymentMethod: 'payforme',
    paymentLink,
  };
  const immediateEmail = resolveImmediateOrderEmail({
    effectivePaymentMethod: 'payforme',
    isWalletFullyPaid: false,
    isQuizVoucherFullyPaid: false,
    orderPaymentStatus: trackedOrder.payment_status,
    requestPaymentStatus: trackedOrder.payment_status,
    paymentStatus: trackedOrder.payment_status,
    amountPaid: creditedPaid,
    orderNumber: orderNum,
  });

  const notificationCtx: ImmediateOrderNotificationContext = {
    supabase,
    order: {
      ...trackedOrder,
      ...order,
      id: order.id,
      tracking_token: trackingToken,
      created_at: trackedOrder.created_at ?? null,
      payment_due_date: trackedOrder.payment_due_date ?? null,
      amount_paid: creditedPaid,
      payment_status: trackedOrder.payment_status ?? null,
      total: orderTotal,
    },
    orderNum,
    merchant,
    merchantId,
    customerId: asTrimmedString(order.customer_id) ?? null,
    customerEmail: resolvedEmail,
    customerName,
    customerPhone: customerPhone || null,
    effectivePaymentMethod: 'payforme',
    paymentStatus: trackedOrder.payment_status ?? null,
    orderTotal,
    orderSubtotal,
    orderShippingFee,
    orderCurrency,
    amountDueToGateway,
    savingsAmountUsed,
    walletAmountUsed,
    isWalletFullyPaid: false,
    isQuizVoucherFullyPaid: false,
    idempotencyReplayed: false,
    emailData,
    immediateEmail,
    replyToEmail:
      merchant.support_email ||
      merchant.email ||
      `support@${merchant.slug}.${rootDomain}`,
    senderName: merchant.email_sender_name
      ? `${merchant.email_sender_name} Orders`
      : `${merchant.business_name} Orders`,
    paymentLink,
    trackingToken,
    shippingAddress,
  };

  return {
    notificationCtx,
    existingVirtualAccount: toReceiptVirtualAccount(
      trackedOrder.payment_accounts,
      customerName
    ),
    orderNum,
    customerName,
    orderTotal,
    orderCurrency,
    paymentStatus: trackedOrder.payment_status ?? 'unpaid',
    amountDueToGateway,
  };
}
