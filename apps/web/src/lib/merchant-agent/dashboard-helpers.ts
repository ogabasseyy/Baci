import {
  type DailyBriefingOutput,
  type FailedCheckoutListOutput,
  MERCHANT_AGENT_CONTRACT_VERSION,
} from '@baci/shared/contracts';
import { hasPermission } from '@/lib/api-auth';
import type { MerchantAgentAuthContext } from './auth-context';

interface BranchResolution {
  branchId: string | null;
  branchName: string | null;
}

async function resolveBranchScope(
  ctx: MerchantAgentAuthContext,
  requestedBranchId: string | null | undefined
): Promise<BranchResolution> {
  if (!requestedBranchId) {
    return { branchId: null, branchName: null };
  }
  const { data, error } = await ctx.supabase
    .from('branches')
    .select('id, name')
    .eq('id', requestedBranchId)
    .eq('merchant_id', ctx.merchantId)
    .maybeSingle();

  if (error) {
    throw new Error(`Branch lookup failed: ${error.message}`);
  }
  if (!data) {
    throw new Error('BRANCH_NOT_FOUND');
  }
  return { branchId: data.id, branchName: data.name };
}

function computeBriefingDateBoundaries(
  timezoneOffsetMinutes = 0,
  now = new Date()
): { todayStart: Date; monthStart: Date } {
  const offsetMs = timezoneOffsetMinutes * 60_000;
  const localNow = new Date(now.getTime() - offsetMs);
  const year = localNow.getUTCFullYear();
  const month = localNow.getUTCMonth();
  const day = localNow.getUTCDate();
  return {
    todayStart: new Date(Date.UTC(year, month, day) + offsetMs),
    monthStart: new Date(Date.UTC(year, month, 1) + offsetMs),
  };
}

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
  const effectiveScope = branchId ? 'branch' : 'merchant_wide';

  const canViewOrders = hasPermission(ctx.access, 'orders', 'view');
  const canViewAnalytics = hasPermission(ctx.access, 'analytics', 'view');
  const canViewProducts = hasPermission(ctx.access, 'products', 'view');

  const { todayStart, monthStart } = computeBriefingDateBoundaries(
    timezoneOffsetMinutes
  );

  // 1. Orders counts + full-scope failed checkout totals (STRICTLY gated by orders:view)
  let ordersSection: DailyBriefingOutput['orders'] = {
    authorized: false,
    scope: effectiveScope,
    branchName,
  };
  let failedSection: DailyBriefingOutput['failedCheckouts'] = {
    authorized: false,
    scope: effectiveScope,
    branchName,
  };

  if (canViewOrders) {
    let unpaidQuery = ctx.supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .eq('merchant_id', ctx.merchantId)
      .in('payment_status', ['unpaid', 'pending', 'partially_paid'])
      .neq('shipping_status', 'cancelled');
    if (branchId) {
      unpaidQuery = unpaidQuery.eq('branch_id', branchId);
    }

    const [countsResult, unpaidCountResult, failedSummaryResult] =
      await Promise.all([
        ctx.supabase.rpc('get_mobile_admin_order_counts', {
          p_merchant_id: ctx.merchantId,
          p_branch_id: branchId,
        }),
        unpaidQuery,
        ctx.supabase.rpc('get_merchant_agent_failed_checkout_summary', {
          p_merchant_id: ctx.merchantId,
          p_branch_id: branchId,
        }),
      ]);

    if (countsResult.error || !countsResult.data || unpaidCountResult.error) {
      ordersSection = {
        authorized: true,
        unavailable: true,
        scope: effectiveScope,
        branchName,
      };
    } else {
      const counts = countsResult.data as Record<string, number>;
      const allCount = Number(counts.all ?? 0);
      ordersSection = {
        authorized: true,
        scope: effectiveScope,
        branchName,
        totalCount: allCount,
        unpaidCount: Number(unpaidCountResult.count ?? 0),
        pendingCount: Number(counts.pending ?? 0),
        processingCount: Number(counts.processing ?? 0),
        shippedCount: Number(counts.shipped ?? 0),
        deliveredCount: Number(counts.delivered ?? 0),
      };
    }

    if (failedSummaryResult.error || !failedSummaryResult.data) {
      failedSection = {
        authorized: true,
        unavailable: true,
        scope: effectiveScope,
        branchName,
      };
    } else {
      const summary = failedSummaryResult.data as {
        count?: number | string;
        total_at_risk?: number | string;
      };
      failedSection = {
        authorized: true,
        scope: effectiveScope,
        branchName,
        count: Number(summary.count ?? 0),
        totalAtRisk: Number(summary.total_at_risk ?? 0),
      };
    }
  }

  // 2. Revenue metrics (STRICTLY gated by analytics:view)
  let revenueSection: DailyBriefingOutput['revenue'] = {
    authorized: false,
    scope: effectiveScope,
    branchName,
  };

  if (canViewAnalytics) {
    const [todayRes, monthRes] = await Promise.all([
      ctx.supabase.rpc('get_mobile_admin_dashboard_stats', {
        p_merchant_id: ctx.merchantId,
        p_branch_id: branchId,
        p_start_at: todayStart.toISOString(),
        p_previous_start_at: null,
        p_previous_end_at: null,
      }),
      ctx.supabase.rpc('get_mobile_admin_dashboard_stats', {
        p_merchant_id: ctx.merchantId,
        p_branch_id: branchId,
        p_start_at: monthStart.toISOString(),
        p_previous_start_at: null,
        p_previous_end_at: null,
      }),
    ]);

    if (todayRes.error || monthRes.error || !todayRes.data || !monthRes.data) {
      revenueSection = {
        authorized: true,
        unavailable: true,
        scope: effectiveScope,
        branchName,
      };
    } else {
      const todayStats = todayRes.data as Record<string, number>;
      const monthStats = monthRes.data as Record<string, number>;

      revenueSection = {
        authorized: true,
        scope: effectiveScope,
        branchName,
        todayRevenue: Number(todayStats.revenue ?? 0),
        monthRevenue: Number(monthStats.revenue ?? 0),
        todayOrders: Number(todayStats.orders ?? 0),
        pendingOrders: Number(todayStats.pendingOrders ?? 0),
      };
    }
  }

  // 3. Low stock summary (STRICTLY gated by products:view, effective inventory & per-product thresholds)
  let lowStockSection: DailyBriefingOutput['lowStock'] = {
    authorized: false,
    scope: 'merchant_wide',
    branchName: null,
  };

  if (canViewProducts) {
    const defaultThreshold = 5;
    const { data: lowStockSummary, error: lowStockError } =
      await ctx.supabase.rpc('get_merchant_agent_low_stock_summary', {
        p_merchant_id: ctx.merchantId,
        p_branch_id: null,
      });

    if (lowStockError || !lowStockSummary) {
      lowStockSection = {
        authorized: true,
        unavailable: true,
        scope: 'merchant_wide',
        branchName: null,
      };
    } else {
      const summary = lowStockSummary as {
        count?: number;
        sampleNames?: unknown;
      };
      const sampleNames = Array.isArray(summary.sampleNames)
        ? summary.sampleNames
            .filter((entry): entry is string => typeof entry === 'string')
            .slice(0, 5)
        : [];
      lowStockSection = {
        authorized: true,
        scope: 'merchant_wide',
        branchName: null,
        count: Number(summary.count ?? sampleNames.length),
        threshold: defaultThreshold,
        sampleNames,
      };
    }
  }

  return {
    contractVersion: MERCHANT_AGENT_CONTRACT_VERSION,
    currency: ctx.merchantMeta.currency,
    generatedAt: new Date().toISOString(),
    orders: ordersSection,
    failedCheckouts: failedSection,
    revenue: revenueSection,
    lowStock: lowStockSection,
  };
}
