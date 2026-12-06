import {
  type DailyBriefingOutput,
  type FailedCheckoutListOutput,
  MERCHANT_AGENT_CONTRACT_VERSION,
} from '@baci/shared/contracts';
import { hasPermission } from '@/lib/api-auth';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  computeBriefingDateBoundaries,
  fetchBriefingLowStock,
  fetchBriefingOrdersAndFailed,
  fetchBriefingRevenue,
  resolveBranchScope,
} from './dashboard-briefing-sections';

interface FailedCheckoutRow {
  id: string;
  order_number: string;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  total: number | string | null;
  amount_paid: number | string | null;
  currency: string | null;
  payment_status: string | null;
  shipping_status: string | null;
  created_at: string;
  transactions:
    | Array<{
        status?: string | null;
        gateway?: string | null;
        description?: string | null;
      }>
    | {
        status?: string | null;
        gateway?: string | null;
        description?: string | null;
      }
    | null;
}

export async function getMerchantFailedCheckouts(
  ctx: MerchantAgentAuthContext,
  requestedBranchId?: string | null,
  limit = 10
): Promise<FailedCheckoutListOutput> {
  if (!hasPermission(ctx.access, 'orders', 'view')) {
    throw new Error('FORBIDDEN_ORDERS_VIEW');
  }

  const { branchId, branchName } = await resolveBranchScope(
    ctx,
    requestedBranchId
  );

  // Explicit FK disambiguation (`transactions!transactions_order_id_fkey`) avoids PGRST201.
  let query = ctx.supabase
    .from('orders')
    .select(
      'id, order_number, customer_name, customer_email, customer_phone, total, amount_paid, currency, payment_status, shipping_status, created_at, transactions!transactions_order_id_fkey(status, gateway, description)'
    )
    .eq('merchant_id', ctx.merchantId)
    .in('payment_status', ['unpaid', 'failed', 'pending'])
    .is('cancelled_at', null)
    .not('shipping_status', 'in', '("cancelled","canceled","returned")')
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 25));

  if (branchId) {
    query = query.eq('branch_id', branchId);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to fetch failed checkouts: ${error.message}`);
  }

  const rows = (data ?? []) as unknown as FailedCheckoutRow[];
  const items = rows.map((row) => {
    const txList = Array.isArray(row.transactions)
      ? row.transactions
      : row.transactions
        ? [row.transactions]
        : [];
    const failedTx =
      txList.find((t) => t.status === 'failed' || t.status === 'abandoned') ??
      txList[0];

    return {
      orderId: row.id,
      orderNumber: row.order_number,
      customerName: row.customer_name?.trim() || 'Customer',
      customerEmail: row.customer_email,
      customerPhone: row.customer_phone,
      total: Number(row.total ?? 0),
      amountPaid: Number(row.amount_paid ?? 0),
      currency: row.currency || ctx.merchantMeta.currency,
      paymentStatus: row.payment_status || 'unpaid',
      shippingStatus: row.shipping_status || 'pending',
      createdAt: row.created_at,
      failureReason: failedTx?.description ?? null,
      gateway: failedTx?.gateway ?? null,
    };
  });

  return {
    contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
    scope: branchId ? 'branch' : 'merchant_wide',
    branchName,
    currency: ctx.merchantMeta.currency,
    items,
  };
}

export async function getMerchantDailyBriefing(
  ctx: MerchantAgentAuthContext,
  requestedBranchId?: string | null,
  timezoneOffsetMinutes = 0
): Promise<DailyBriefingOutput> {
  const { branchId, branchName } = await resolveBranchScope(
    ctx,
    requestedBranchId
  );
  const effectiveScope: 'branch' | 'merchant_wide' = branchId
    ? 'branch'
    : 'merchant_wide';

  const canViewOrders = hasPermission(ctx.access, 'orders', 'view');
  const canViewAnalytics = hasPermission(ctx.access, 'analytics', 'view');
  const canViewProducts = hasPermission(ctx.access, 'products', 'view');

  const { todayStart, monthStart } = computeBriefingDateBoundaries(
    timezoneOffsetMinutes
  );

  const [ordersAndFailed, revenueSection, lowStockSection] = await Promise.all([
    canViewOrders
      ? fetchBriefingOrdersAndFailed(ctx, branchId, branchName)
      : Promise.resolve({
          orders: {
            authorized: false as const,
            scope: effectiveScope,
            branchName,
          },
          failedCheckouts: {
            authorized: false as const,
            scope: effectiveScope,
            branchName,
          },
        }),
    canViewAnalytics
      ? fetchBriefingRevenue(ctx, branchId, branchName, todayStart, monthStart)
      : Promise.resolve({
          authorized: false as const,
          scope: effectiveScope,
          branchName,
        }),
    canViewProducts
      ? fetchBriefingLowStock(ctx)
      : Promise.resolve({
          authorized: false as const,
          scope: 'merchant_wide' as const,
          branchName: null,
        }),
  ]);

  return {
    contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
    currency: ctx.merchantMeta.currency,
    generatedAt: new Date().toISOString(),
    orders: ordersAndFailed.orders,
    failedCheckouts: ordersAndFailed.failedCheckouts,
    revenue: revenueSection,
    lowStock: lowStockSection,
  };
}
