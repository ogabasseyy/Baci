import { describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  getMerchantDailyBriefing,
  getMerchantFailedCheckouts,
} from './dashboard-helpers';

const MERCHANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BRANCH_A = 'd1111111-1111-4111-8111-111111111111';

interface MockDashboardOptions {
  branchRow?: { id: string; name: string } | null;
  branchError?: { message: string } | null;
  orderCountsError?: { message: string } | null;
  failedSummary?: { count: number; total_at_risk: number };
  failedSummaryError?: { message: string } | null;
  revenueError?: { message: string } | null;
  lowStockError?: { message: string } | null;
  lowStockCount?: number;
  unpaidCount?: number;
  failedOrderRows?: Record<string, unknown>[];
}

function createDashboardMockCtx(
  permissions: Record<string, Record<string, boolean>>,
  isOwner = false,
  options: MockDashboardOptions = {}
) {
  const eqCalls: Array<{ table: string; col: string; val: unknown }> = [];
  const selectCalls: Array<{ table: string; cols: string }> = [];
  const limitCalls: Array<{ table: string; value: number }> = [];
  let statsCallIndex = 0;

  const rpcSpy = vi.fn(async (fn: string, _args?: Record<string, unknown>) => {
    if (fn === 'get_mobile_admin_order_counts') {
      if (options.orderCountsError) {
        return { data: null, error: options.orderCountsError };
      }
      return {
        data: {
          all: 10,
          paid: 7,
          pending: 2,
          processing: 1,
          shipped: 2,
          delivered: 5,
        },
        error: null,
      };
    }
    if (fn === 'get_merchant_agent_failed_checkout_summary') {
      if (options.failedSummaryError) {
        return { data: null, error: options.failedSummaryError };
      }
      return {
        data: options.failedSummary ?? { count: 1, total_at_risk: 40000 },
        error: null,
      };
    }
    if (fn === 'get_merchant_agent_low_stock_summary') {
      if (options.lowStockError) {
        return { data: null, error: options.lowStockError };
      }
      return {
        data: {
          count: options.lowStockCount ?? 1,
          sampleNames: ['Charger'],
        },
        error: null,
      };
    }
    if (options.revenueError) {
      return { data: null, error: options.revenueError };
    }
    statsCallIndex += 1;
    return statsCallIndex === 1
      ? { data: { revenue: 45000, orders: 4, pendingOrders: 2 }, error: null }
      : {
          data: { revenue: 320000, orders: 22, pendingOrders: 2 },
          error: null,
        };
  });

  const defaultFailedRows = options.failedOrderRows ?? [
    {
      id: '10000001-1111-4111-8111-111111111111',
      order_number: 'ORD-001',
      customer_name: 'Ada',
      customer_email: 'ada@example.test',
      customer_phone: null,
      total: 40000,
      amount_paid: 0,
      currency: 'NGN',
      payment_status: 'failed',
      shipping_status: 'pending',
      created_at: '2026-11-30T05:00:00Z',
      transactions: [
        {
          status: 'failed',
          gateway: 'paystack',
          description: 'Declined',
        },
      ],
    },
  ];

  const from = vi.fn((table: string) => ({
    select: (cols: string) => {
      selectCalls.push({ table, cols });
      let appliedLimit: number | null = null;
      const chain = {
        eq: (col: string, val: unknown) => {
          eqCalls.push({ table, col, val });
          return chain;
        },
        in: () => chain,
        is: () => chain,
        not: () => chain,
        neq: () => chain,
        lte: () => chain,
        order: () => chain,
        limit: (n: number) => {
          appliedLimit = n;
          limitCalls.push({ table, value: n });
          return chain;
        },
        maybeSingle: async () =>
          table === 'branches'
            ? {
                data:
                  options.branchRow === undefined
                    ? { id: BRANCH_A, name: 'Ikeja Branch A' }
                    : options.branchRow,
                error: options.branchError ?? null,
              }
            : { data: null, error: null },
        // biome-ignore lint/suspicious/noThenProperty: Supabase query builder is awaitable
        then: (
          resolve: (val: {
            data: unknown[] | null;
            count?: number | null;
            error: { message: string } | null;
          }) => void
        ) => {
          if (table === 'orders') {
            if (cols === 'id') {
              resolve({
                data: null,
                count: options.unpaidCount ?? 3,
                error: null,
              });
              return;
            }
            const rows =
              appliedLimit === null
                ? defaultFailedRows
                : defaultFailedRows.slice(0, appliedLimit);
            resolve({ data: rows, error: null });
            return;
          }
          if (options.lowStockError) {
            resolve({ data: null, count: null, error: options.lowStockError });
            return;
          }
          const productRows = [
            {
              id: 'p1',
              name: 'Charger',
              stock_quantity: 2,
              stock: 2,
              low_stock_threshold: 5,
            },
          ];
          resolve({
            data: productRows,
            count: options.lowStockCount ?? productRows.length,
            error: null,
          });
        },
      };
      return chain;
    },
  }));

  const ctx: MerchantAgentAuthContext = {
    supabase: {
      rpc: rpcSpy,
      from,
    } as unknown as MerchantAgentAuthContext['supabase'],
    userId: '11111111-1111-4111-8111-111111111111',
    merchantId: MERCHANT_ID,
    merchantSlug: 'pilot-store',
    businessName: 'Pilot Store',
    access: {
      merchantId: MERCHANT_ID,
      role: isOwner ? 'owner' : 'blog_manager',
      isOwner,
      isStaff: !isOwner,
      permissions,
    },
    merchantMeta: {
      currency: 'NGN',
      supportEmail: null,
      emailSenderName: null,
      taxIdentificationNumber: null,
      cacRcNumber: null,
    },
  };

  return { ctx, rpcSpy, eqCalls, selectCalls, limitCalls };
}

describe('dashboard-helpers RBAC and branch isolation', () => {
  it('omits orders, analytics, and lowStock for restricted blog_manager without calling order-count RPC', async () => {
    const { ctx, rpcSpy } = createDashboardMockCtx({
      marketing: { view: true },
    });

    const briefing = await getMerchantDailyBriefing(ctx, BRANCH_A);

    expect(rpcSpy).not.toHaveBeenCalled();
    expect(briefing.orders.authorized).toBe(false);
    expect(briefing.failedCheckouts.authorized).toBe(false);
    expect(briefing.revenue.authorized).toBe(false);
    expect(briefing.lowStock.authorized).toBe(false);
  });

  it('scopes orders, revenue (day + month RPCs), and failed checkouts to branch while keeping lowStock merchant_wide', async () => {
    const { ctx, rpcSpy, eqCalls, selectCalls } = createDashboardMockCtx(
      { full_access: { all: true } },
      true,
      { lowStockCount: 21 }
    );

    const briefing = await getMerchantDailyBriefing(ctx, BRANCH_A, -60);

    expect(briefing.orders.authorized).toBe(true);
    expect(briefing.orders.scope).toBe('branch');
    expect(briefing.orders.branchName).toBe('Ikeja Branch A');
    expect(briefing.orders.unpaidCount).toBe(3);

    expect(briefing.failedCheckouts.authorized).toBe(true);
    expect(briefing.failedCheckouts.scope).toBe('branch');
    expect(briefing.failedCheckouts.totalAtRisk).toBe(40000);

    expect(briefing.revenue.authorized).toBe(true);
    expect(briefing.revenue.scope).toBe('branch');
    expect(briefing.revenue.todayRevenue).toBe(45000);
    expect(briefing.revenue.monthRevenue).toBe(320000);

    expect(briefing.lowStock.authorized).toBe(true);
    expect(briefing.lowStock.scope).toBe('merchant_wide');
    expect(briefing.lowStock.count).toBe(21);

    expect(rpcSpy).toHaveBeenCalledWith('get_mobile_admin_order_counts', {
      p_merchant_id: MERCHANT_ID,
      p_branch_id: BRANCH_A,
    });
    expect(rpcSpy).toHaveBeenCalledWith(
      'get_merchant_agent_failed_checkout_summary',
      {
        p_merchant_id: MERCHANT_ID,
        p_branch_id: BRANCH_A,
      }
    );
    const revenueCalls = rpcSpy.mock.calls.filter(
      ([fn]) => fn === 'get_mobile_admin_dashboard_stats'
    );
    expect(revenueCalls).toHaveLength(2);
    expect(revenueCalls[0]?.[1]).toEqual(
      expect.objectContaining({
        p_merchant_id: MERCHANT_ID,
        p_branch_id: BRANCH_A,
      })
    );
    expect(revenueCalls[1]?.[1]).toEqual(
      expect.objectContaining({
        p_merchant_id: MERCHANT_ID,
        p_branch_id: BRANCH_A,
      })
    );
    // UTC+1 midnight is 23:00:00.000Z
    expect(String(revenueCalls[0]?.[1]?.p_start_at)).toContain(
      'T23:00:00.000Z'
    );

    // Preview list still uses branch filter and explicit FK disambiguation
    await getMerchantFailedCheckouts(ctx, BRANCH_A, 10);
    expect(
      eqCalls.some(
        (c) =>
          c.table === 'orders' && c.col === 'branch_id' && c.val === BRANCH_A
      )
    ).toBe(true);
    expect(
      selectCalls.some(
        (s) =>
          s.table === 'orders' &&
          s.cols.includes('transactions!transactions_order_id_fkey')
      )
    ).toBe(true);
  });

  it('uses SQL aggregate summary for 1,001+ failed checkouts without 1,000-row cap while capping preview list', async () => {
    const failedOrderRows = Array.from({ length: 26 }, (_, idx) => ({
      id: `10000000-1111-4111-8111-${String(idx + 1).padStart(12, '0')}`,
      order_number: `ORD-${idx + 1}`,
      customer_name: `Customer ${idx + 1}`,
      customer_email: null,
      customer_phone: null,
      total: 10000,
      amount_paid: 0,
      currency: 'NGN',
      payment_status: 'unpaid',
      shipping_status: 'pending',
      created_at: '2026-11-30T05:00:00Z',
      transactions: [],
    }));
    const { ctx } = createDashboardMockCtx({ orders: { view: true } }, false, {
      failedOrderRows,
      failedSummary: { count: 1001, total_at_risk: 10010000 },
    });

    const briefing = await getMerchantDailyBriefing(ctx, null);
    expect(briefing.failedCheckouts.count).toBe(1001);
    expect(briefing.failedCheckouts.totalAtRisk).toBe(10010000);

    const preview = await getMerchantFailedCheckouts(ctx, null, 10);
    expect(preview.items).toHaveLength(10);
  });

  it('marks failed RPC/query sections unavailable instead of fabricating zero metrics', async () => {
    const { ctx } = createDashboardMockCtx(
      { full_access: { all: true } },
      true,
      {
        orderCountsError: { message: 'rpc timeout' },
        revenueError: { message: 'analytics db offline' },
        lowStockError: { message: 'products query failed' },
      }
    );

    const briefing = await getMerchantDailyBriefing(ctx, null);
    expect(briefing.orders.authorized).toBe(true);
    expect(briefing.orders.unavailable).toBe(true);
    expect(briefing.orders.totalCount).toBeUndefined();

    expect(briefing.revenue.authorized).toBe(true);
    expect(briefing.revenue.unavailable).toBe(true);
    expect(briefing.revenue.todayRevenue).toBeUndefined();

    expect(briefing.lowStock.authorized).toBe(true);
    expect(briefing.lowStock.unavailable).toBe(true);
    expect(briefing.lowStock.count).toBeUndefined();
  });

  it('rejects unknown requested branch instead of widening to merchant_wide', async () => {
    const { ctx } = createDashboardMockCtx(
      { full_access: { all: true } },
      true,
      { branchRow: null }
    );
    await expect(getMerchantDailyBriefing(ctx, BRANCH_A)).rejects.toThrow(
      'BRANCH_NOT_FOUND'
    );
  });

  it('blocks getMerchantFailedCheckouts without orders:view', async () => {
    const { ctx } = createDashboardMockCtx({ products: { view: true } });
    await expect(getMerchantFailedCheckouts(ctx, null)).rejects.toThrow(
      'FORBIDDEN_ORDERS_VIEW'
    );
  });
});
