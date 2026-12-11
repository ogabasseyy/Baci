import { selectPreferredOrderPaymentAccount } from '@baci/shared';
import { buildOrderTrackingLink } from '@/lib/build-order-tracking-link';
import type { MerchantAgentAuthContext } from './auth-context';

export function normalizeWhatsAppPhone(
  phone: string | null | undefined
): string | null {
  if (!phone) return null;
  let digits = phone.replace(/[^\d]/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && /^0[789]/.test(digits)) {
    digits = `234${digits.slice(1)}`;
  } else if (digits.length === 10 && /^[789]/.test(digits)) {
    digits = `234${digits}`;
  }
  if (digits.length < 10 || digits.length > 15 || digits.startsWith('0')) {
    return null;
  }
  return digits;
}

export interface ReminderOrderContext {
  orderId: string;
  orderNumber: string;
  customerId: string | null;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  total: number;
  amountPaid: number;
  balanceDue: number;
  currency: string;
  merchantUrl: string;
  paymentLink: string;
  whatsappShareUrl: string;
  dvaSummary: {
    accountName: string;
    accountNumber: string;
    bankName: string;
  } | null;
  items: Array<{ name: string; quantity: number; price: number }>;
}

export class ReminderOrderQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReminderOrderQueryError';
  }
}

export async function loadReminderOrderContext(
  ctx: MerchantAgentAuthContext,
  orderId: string
): Promise<ReminderOrderContext | null> {
  const { data: order, error: orderError } = await ctx.supabase
    .from('orders')
    .select(
      'id, order_number, total, amount_paid, customer_id, customer_name, customer_email, customer_phone, payment_status, currency, tracking_token'
    )
    .eq('id', orderId)
    .eq('merchant_id', ctx.merchantId)
    .maybeSingle();

  if (orderError) {
    throw new ReminderOrderQueryError(
      `Failed to load order for reminder: ${orderError.message}`
    );
  }
  if (!order) return null;

  const [itemsRes, accountsRes] = await Promise.all([
    ctx.supabase
      .from('order_items')
      .select('name, quantity, price')
      .eq('order_id', order.id),
    ctx.supabase
      .from('order_payment_accounts')
      .select(
        'id, account_number, bank_name, account_name, provider, assignment_customer_email_source, created_at, assigned_at, expires_at'
      )
      .eq('order_id', order.id)
      .order('created_at', { ascending: false }),
  ]);

  if (itemsRes.error) {
    throw new ReminderOrderQueryError(
      `Failed to load order items for reminder: ${itemsRes.error.message}`
    );
  }
  if (accountsRes.error) {
    throw new ReminderOrderQueryError(
      `Failed to load payment accounts for reminder: ${accountsRes.error.message}`
    );
  }

  const orderItems = itemsRes.data;
  const paymentAccounts = accountsRes.data;

  const virtualAccount = selectPreferredOrderPaymentAccount(paymentAccounts);
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN || 'usebaci.com';
  const merchantUrl = ctx.merchantSlug
    ? `https://${ctx.merchantSlug}.${rootDomain}`
    : `https://${rootDomain}`;
  const paymentLink = buildOrderTrackingLink(
    merchantUrl,
    { id: order.id, tracking_token: order.tracking_token },
    order.customer_email
  );
  const dvaSummary = virtualAccount
    ? {
        accountName: virtualAccount.account_name,
        accountNumber: virtualAccount.account_number,
        bankName: virtualAccount.bank_name,
      }
    : null;

  const currency = order.currency || ctx.merchantMeta.currency;
  const total = Number(order.total ?? 0);
  const amountPaid = Number(order.amount_paid ?? 0);
  const balanceDue = Math.max(0, total - amountPaid);
  const customerName = order.customer_name?.trim() || 'Customer';
  const normalizedPhone = normalizeWhatsAppPhone(order.customer_phone);
  const whatsappText = `Hi ${customerName}, friendly reminder for Order #${order.order_number} (Balance: ${currency} ${balanceDue.toLocaleString()}). Complete payment securely here: ${paymentLink}`;
  const whatsappShareUrl = `${normalizedPhone ? `https://wa.me/${normalizedPhone}` : 'https://wa.me/'}?text=${encodeURIComponent(whatsappText)}`;

  return {
    orderId: order.id,
    orderNumber: order.order_number,
    customerId: order.customer_id ?? null,
    customerName,
    customerEmail: order.customer_email ?? null,
    customerPhone: order.customer_phone ?? null,
    total,
    amountPaid,
    balanceDue,
    currency,
    merchantUrl,
    paymentLink,
    whatsappShareUrl,
    dvaSummary,
    items: (orderItems ?? []).map((item) => ({
      name: item.name,
      quantity: Number(item.quantity ?? 1),
      price: Number(item.price ?? 0),
    })),
  };
}
