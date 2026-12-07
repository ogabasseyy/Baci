import {
  MERCHANT_AGENT_CONTRACT_VERSION,
  type OrderDetailOutput,
  type OrderListOutput,
} from '@baci/shared/contracts';
import { cancelledTerminalRejection } from '@/app/api/orders/[id]/evaluate-order-cancelled-transition';
import { hasPermission } from '@/lib/api-auth';
import { sanitizeText } from '@/lib/sanitize-core';
import type { MerchantAgentAuthContext } from './auth-context';

function normalizeShippingStatus(status: string | null | undefined): string {
  if (status === 'fulfilled') return 'delivered';
  return status || 'pending';
}

function escapePostgrestIlikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function quotePostgrestFilterValue(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

export async function listMerchantOrders(
  ctx: MerchantAgentAuthContext,
  input: {
    branchId?: string | null;
    paymentStatus?: string;
    shippingStatus?: string;
    search?: string;
    limit?: number;
  }
): Promise<OrderListOutput> {
  if (!hasPermission(ctx.access, 'orders', 'view')) {
    throw new Error('FORBIDDEN_ORDERS_VIEW');
  }

  let branchName: string | null = null;
  let validBranchId: string | null = null;
  if (input.branchId) {
    const { data: branch, error: branchError } = await ctx.supabase
      .from('branches')
      .select('id, name')
      .eq('id', input.branchId)
      .eq('merchant_id', ctx.merchantId)
      .maybeSingle();
    if (branchError) {
      throw new Error(`Branch lookup failed: ${branchError.message}`);
    }
    if (!branch) {
      throw new Error('BRANCH_NOT_FOUND');
    }
    validBranchId = branch.id;
    branchName = branch.name;
  }

  let query = ctx.supabase
    .from('orders')
    .select(
      'id, order_number, customer_name, customer_phone, total, amount_paid, currency, payment_status, shipping_status, created_at, order_items(id)',
      { count: 'exact' }
    )
    .eq('merchant_id', ctx.merchantId)
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(input.limit ?? 10, 1), 25));

  if (validBranchId) query = query.eq('branch_id', validBranchId);
  if (input.paymentStatus) {
    query = query.eq('payment_status', input.paymentStatus);
  }
  if (input.shippingStatus) {
    if (input.shippingStatus === 'delivered') {
      query = query.in('shipping_status', ['delivered', 'fulfilled']);
    } else {
      query = query.eq('shipping_status', input.shippingStatus);
    }
  }
  if (input.search?.trim()) {
    const clean = sanitizeText(input.search, 80).trim();
    if (clean) {
      const quoted = quotePostgrestFilterValue(
        `%${escapePostgrestIlikePattern(clean)}%`
      );
      query = query.or(
        `order_number.ilike.${quoted},customer_name.ilike.${quoted}`
      );
    }
  }

  const { data, count, error } = await query;
  if (error) throw new Error(`Failed to list orders: ${error.message}`);

  return {
    contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
    scope: validBranchId ? 'branch' : 'merchant_wide',
    branchName,
    totalMatched: count ?? data?.length ?? 0,
    items: (data ?? []).map((row) => ({
      id: row.id,
      orderNumber: row.order_number,
      customerName: row.customer_name?.trim() || 'Customer',
      customerPhone: row.customer_phone ?? null,
      total: Number(row.total ?? 0),
      amountPaid: Number(row.amount_paid ?? 0),
      currency: row.currency || ctx.merchantMeta.currency,
      paymentStatus: row.payment_status || 'unpaid',
      shippingStatus: normalizeShippingStatus(row.shipping_status),
      itemCount: Array.isArray(row.order_items) ? row.order_items.length : 0,
      createdAt: row.created_at,
    })),
  };
}

export async function loadMerchantOrderSnapshot(
  ctx: MerchantAgentAuthContext,
  orderId: string
): Promise<{ detail: OrderDetailOutput; rawShippingStatus: string }> {
  if (!hasPermission(ctx.access, 'orders', 'view')) {
    throw new Error('FORBIDDEN_ORDERS_VIEW');
  }

  const { data: order, error } = await ctx.supabase
    .from('orders')
    .select(
      'id, order_number, customer_name, customer_email, customer_phone, subtotal, discount_amount, shipping_fee, tax_amount, total, amount_paid, currency, payment_status, shipping_status, is_credit_order, cancelled_at, shipping_provider, tracking_number, notes, created_at, updated_at, order_items(id, product_id, name, variant_name, quantity, price)'
    )
    .eq('id', orderId)
    .eq('merchant_id', ctx.merchantId)
    .maybeSingle();

  if (error) {
    throw new Error(`Order lookup failed: ${error.message}`);
  }
  if (!order) throw new Error('ORDER_NOT_FOUND');

  const rawShippingStatus = order.shipping_status || 'pending';
  const normalizedShippingStatus = normalizeShippingStatus(
    order.shipping_status
  );

  const isCancelled =
    order.cancelled_at !== null ||
    cancelledTerminalRejection({
      existingPaymentStatus: order.payment_status,
      existingShippingStatus: normalizedShippingStatus,
    }) !== null;

  const canEdit = hasPermission(ctx.access, 'orders', 'edit');
  const canFulfill = hasPermission(ctx.access, 'orders', 'fulfill');

  return {
    rawShippingStatus,
    detail: {
      contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
      id: order.id,
      orderNumber: order.order_number,
      customerName: order.customer_name?.trim() || 'Customer',
      customerEmail: order.customer_email ?? null,
      customerPhone: order.customer_phone ?? null,
      subtotal: Number(order.subtotal ?? 0),
      discountAmount: Number(order.discount_amount ?? 0),
      shippingFee: Number(order.shipping_fee ?? 0),
      taxAmount: Number(order.tax_amount ?? 0),
      total: Number(order.total ?? 0),
      amountPaid: Number(order.amount_paid ?? 0),
      currency: order.currency || ctx.merchantMeta.currency,
      paymentStatus: order.payment_status || 'unpaid',
      shippingStatus: normalizedShippingStatus,
      isCancelled,
      isCreditOrder: Boolean(order.is_credit_order),
      shippingProvider: order.shipping_provider ?? null,
      trackingNumber: order.tracking_number ?? null,
      notes: order.notes ?? null,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      items: (order.order_items ?? []).map((item) => ({
        id: item.id,
        productId: item.product_id ?? null,
        name: item.name,
        variantName: item.variant_name ?? null,
        quantity: Number(item.quantity ?? 1),
        price: Number(item.price ?? 0),
      })),
      canUpdateStatus:
        canEdit &&
        !isCancelled &&
        normalizedShippingStatus !== 'returned' &&
        normalizedShippingStatus !== 'delivered',
      canSelfFulfill:
        canFulfill &&
        !isCancelled &&
        !['shipped', 'delivered', 'returned'].includes(
          normalizedShippingStatus
        ),
      canSendReminder:
        canEdit &&
        !isCancelled &&
        !['paid', 'refunded'].includes(order.payment_status || ''),
    },
  };
}

export async function getMerchantOrderDetails(
  ctx: MerchantAgentAuthContext,
  orderId: string
): Promise<OrderDetailOutput> {
  const { detail } = await loadMerchantOrderSnapshot(ctx, orderId);
  return detail;
}
