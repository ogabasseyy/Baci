import type { DailyBriefingOutput } from '@baci/shared/contracts';
import type { MerchantAgentAuthContext } from './auth-context';

export interface BranchResolution {
  branchId: string | null;
  branchName: string | null;
}

export async function resolveBranchScope(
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

export function computeBriefingDateBoundaries(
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

export async function fetchBriefingOrdersAndFailed(
  ctx: MerchantAgentAuthContext,
  branchId: string | null,
  branchName: string | null
): Promise<{
  orders: DailyBriefingOutput['orders'];
  failedCheckouts: DailyBriefingOutput['failedCheckouts'];
}> {
  const scope = branchId ? 'branch' : 'merchant_wide';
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

  let orders: DailyBriefingOutput['orders'];
  if (countsResult.error || !countsResult.data || unpaidCountResult.error) {
    orders = { authorized: true, unavailable: true, scope, branchName };
  } else {
    const counts = countsResult.data as Record<string, number>;
    orders = {
      authorized: true,
      scope,
      branchName,
      totalCount: Number(counts.all ?? 0),
      unpaidCount: Number(unpaidCountResult.count ?? 0),
      pendingCount: Number(counts.pending ?? 0),
      processingCount: Number(counts.processing ?? 0),
      shippedCount: Number(counts.shipped ?? 0),
      deliveredCount: Number(counts.delivered ?? 0),
    };
  }

  let failedCheckouts: DailyBriefingOutput['failedCheckouts'];
  if (failedSummaryResult.error || !failedSummaryResult.data) {
    failedCheckouts = {
      authorized: true,
      unavailable: true,
      scope,
      branchName,
    };
  } else {
    const summary = failedSummaryResult.data as {
      count?: number | string;
      total_at_risk?: number | string;
    };
    failedCheckouts = {
      authorized: true,
      scope,
      branchName,
      count: Number(summary.count ?? 0),
      totalAtRisk: Number(summary.total_at_risk ?? 0),
    };
  }

  return { orders, failedCheckouts };
}

export async function fetchBriefingRevenue(
  ctx: MerchantAgentAuthContext,
  branchId: string | null,
  branchName: string | null,
  todayStart: Date,
  monthStart: Date
): Promise<DailyBriefingOutput['revenue']> {
  const scope = branchId ? 'branch' : 'merchant_wide';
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
    return { authorized: true, unavailable: true, scope, branchName };
  }
  const todayStats = todayRes.data as Record<string, number>;
  const monthStats = monthRes.data as Record<string, number>;
  return {
    authorized: true,
    scope,
    branchName,
    todayRevenue: Number(todayStats.revenue ?? 0),
    monthRevenue: Number(monthStats.revenue ?? 0),
    todayOrders: Number(todayStats.orders ?? 0),
    pendingOrders: Number(todayStats.pendingOrders ?? 0),
  };
}

export async function fetchBriefingLowStock(
  ctx: MerchantAgentAuthContext
): Promise<DailyBriefingOutput['lowStock']> {
  const defaultThreshold = 5;
  const { data: lowStockSummary, error: lowStockError } =
    await ctx.supabase.rpc('get_merchant_agent_low_stock_summary', {
      p_merchant_id: ctx.merchantId,
      p_branch_id: null,
    });

  if (lowStockError || !lowStockSummary) {
    return {
      authorized: true,
      unavailable: true,
      scope: 'merchant_wide',
      branchName: null,
    };
  }
  const summary = lowStockSummary as {
    count?: number;
    sampleNames?: unknown;
  };
  const sampleNames = Array.isArray(summary.sampleNames)
    ? summary.sampleNames
        .filter((entry): entry is string => typeof entry === 'string')
        .slice(0, 5)
    : [];
  return {
    authorized: true,
    scope: 'merchant_wide',
    branchName: null,
    count: Number(summary.count ?? sampleNames.length),
    threshold: defaultThreshold,
    sampleNames,
  };
}
