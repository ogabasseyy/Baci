import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantAgentAuthContext } from './auth-context';
import {
  createMerchantAgentManualOrder,
  getMerchantOrderDetails,
  listMerchantOrders,
  proposeOrderStatusUpdate,
  proposePaymentReminder,
  proposeSelfFulfillOrder,
} from './order-helpers';

const MERCHANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '10000001-1111-4111-8111-111111111111';
const BRANCH_ID = 'd1111111-1111-4111-8111-111111111111';

function makeOrderCtx(
  orderRow: Record<string, unknown>,
  rpcImpl: (
    fn?: string,
    args?: Record<string, unknown>
  ) => Promise<{ data: unknown; error: null }> = async () => ({
    data: {
      approval_id: '77777777-7777-4777-8777-777777777777',
      expires_at: '2026-11-30T08:00:00.000Z',
    },
    error: null,
  }),
  options: {
    branchRow?: { id: string; name: string } | null;
    listRows?: Record<string, unknown>[];
  } = {}
) {
  const orCalls: string[] = [];
  const rpcSpy = vi.fn(rpcImpl);

  const from = vi.fn((table: string) => {
    if (table === 'branches') {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: options.branchRow ?? null,
                error: null,
              }),
            }),
          }),
        }),
      };
    }
    const chain = {
      eq: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      or: (expr: string) => {
        orCalls.push(expr);
        return chain;
      },
      maybeSingle: async () => ({ data: orderRow, error: null }),
      // biome-ignore lint/suspicious/noThenProperty: Supabase query builder is awaitable
      then: (
        resolve: (val: { data: unknown[]; count: number; error: null }) => void
      ) => {
        const rows = options.listRows ?? [];
        resolve({ data: rows, count: rows.length, error: null });
      },
    };
    return { select: () => chain };
  });

  const ctx: MerchantAgentAuthContext = {
    supabase: {
      rpc: rpcSpy,
      from,
    } as unknown as MerchantAgentAuthContext['supabase'],
    userId: USER_ID,
    merchantId: MERCHANT_ID,
    merchantSlug: 'pilot-store',
    businessName: 'Pilot Store',
    access: {
      merchantId: MERCHANT_ID,
      role: 'owner',
      isOwner: true,
      isStaff: false,
      permissions: { full_access: { all: true } },
    },
    merchantMeta: {
      currency: 'NGN',
      supportEmail: null,
      emailSenderName: null,
      taxIdentificationNumber: null,
      cacRcNumber: null,
    },
  };
  return { ctx, rpcSpy, orCalls };
}

describe('order-helpers', () => {
  beforeEach(() => {
    vi.stubEnv(
      'MERCHANT_AGENT_RPC_SECRET',
      'merchant_agent_test_secret_0123456789abcdef0123456789abcdef'
    );
  });

  it('rejects proposing processing on a paid, already-cancelled order', async () => {
    const { ctx } = makeOrderCtx({
      id: ORDER_ID,
      order_number: 'ORD-002',
      customer_name: 'Ada',
      customer_email: 'ada@example.test',
      customer_phone: null,
      subtotal: 30000,
      discount_amount: 0,
      shipping_fee: 0,
      tax_amount: 0,
      total: 30000,
      amount_paid: 30000,
      currency: 'NGN',
      payment_status: 'paid',
      shipping_status: 'cancelled',
      is_credit_order: false,
      cancelled_at: '2026-11-29T12:00:00.000Z',
      shipping_provider: null,
      tracking_number: null,
      notes: null,
      created_at: '2026-11-29T10:00:00.000Z',
      updated_at: '2026-11-29T12:00:00.000Z',
      order_items: [],
    });

    await expect(
      proposeOrderStatusUpdate(ctx, {
        orderId: ORDER_ID,
        targetStatus: 'processing',
      })
    ).rejects.toThrow('ORDER_TERMINAL_CANCELLED');
  });

  it('normalizes legacy fulfilled shipping_status to delivered and blocks status/self-fulfill proposals', async () => {
    const { ctx } = makeOrderCtx({
      id: ORDER_ID,
      order_number: 'ORD-LEG',
      customer_name: 'Ada',
      customer_email: 'ada@example.test',
      customer_phone: null,
      subtotal: 30000,
      discount_amount: 0,
      shipping_fee: 0,
      tax_amount: 0,
      total: 30000,
      amount_paid: 30000,
      currency: 'NGN',
      payment_status: 'paid',
      shipping_status: 'fulfilled',
      is_credit_order: false,
      cancelled_at: null,
      shipping_provider: null,
      tracking_number: null,
      notes: null,
      created_at: '2026-11-29T10:00:00.000Z',
      updated_at: '2026-11-29T12:00:00.000Z',
      order_items: [],
    });

    const detail = await getMerchantOrderDetails(ctx, ORDER_ID);
    expect(detail.shippingStatus).toBe('delivered');
    expect(detail.canUpdateStatus).toBe(false);
    expect(detail.canSelfFulfill).toBe(false);

    await expect(
      proposeOrderStatusUpdate(ctx, {
        orderId: ORDER_ID,
        targetStatus: 'delivered',
      })
    ).rejects.toThrow('ORDER_ALREADY_DELIVERED');

    await expect(
      proposeSelfFulfillOrder(ctx, { orderId: ORDER_ID })
    ).rejects.toThrow('ORDER_TERMINAL_OR_SHIPPED');
  });

  it('preserves punctuation via PostgREST quoting in listMerchantOrders and rejects unknown branchId', async () => {
    const { ctx, orCalls } = makeOrderCtx({}, undefined, {
      branchRow: null,
      listRows: [
        {
          id: ORDER_ID,
          order_number: 'ORD-009',
          customer_name: 'Ada (Ikeja)',
          customer_phone: null,
          total: 15000,
          amount_paid: 0,
          currency: 'NGN',
          payment_status: 'pending',
          shipping_status: 'fulfilled',
          created_at: '2026-11-29T10:00:00.000Z',
          order_items: [],
        },
      ],
    });

    const listed = await listMerchantOrders(ctx, { search: 'Ada (Ikeja)' });
    expect(orCalls[0]).toContain('"%Ada (Ikeja)%"');
    expect(listed.items[0]?.shippingStatus).toBe('delivered');

    await expect(
      listMerchantOrders(ctx, { branchId: BRANCH_ID })
    ).rejects.toThrow('BRANCH_NOT_FOUND');
  });

  it('embeds customer_email and raw shipping_status in reminder expected_state_json snapshot', async () => {
    const { ctx, rpcSpy } = makeOrderCtx({
      id: ORDER_ID,
      order_number: 'ORD-003',
      customer_name: 'Ada',
      customer_email: 'ada@example.test',
      customer_phone: '+2348011111111',
      subtotal: 50000,
      discount_amount: 0,
      shipping_fee: 0,
      tax_amount: 0,
      total: 50000,
      amount_paid: 0,
      currency: 'NGN',
      payment_status: 'unpaid',
      shipping_status: 'pending',
      is_credit_order: false,
      cancelled_at: null,
      shipping_provider: null,
      tracking_number: null,
      notes: null,
      created_at: '2026-11-29T10:00:00.000Z',
      updated_at: '2026-11-29T10:00:00.000Z',
      order_items: [],
    });

    const proposal = await proposePaymentReminder(ctx, ORDER_ID);
    expect(proposal.toolName).toBe('sendPaymentReminder');
    expect(rpcSpy).toHaveBeenCalledWith(
      'create_merchant_agent_approval',
      expect.objectContaining({
        p_expected_state_json: expect.objectContaining({
          customer_email: 'ada@example.test',
          payment_status: 'unpaid',
          shipping_status: 'pending',
        }),
      })
    );
  });

  it('maps SQL idempotency conflict to 409 IDEMPOTENCY_KEY_CONFLICT and forwards p_idempotency_key', async () => {
    const idemKey = '44444444-4444-4444-8444-444444444444';
    const { ctx, rpcSpy } = makeOrderCtx({}, async () => ({
      data: { outcome: 'conflict', error_code: 'IDEMPOTENCY_KEY_CONFLICT' },
      error: null,
    }));

    const res = await createMerchantAgentManualOrder(ctx, {
      idempotencyKey: idemKey,
      customerName: 'Ada Obi',
      currency: 'NGN',
      paymentStatus: 'unpaid',
      discountAmount: 0,
      shippingFee: 0,
      taxAmount: 0,
      items: [{ name: 'Charger', quantity: 2, price: 25000 }],
    });

    expect(rpcSpy).toHaveBeenCalledWith(
      'create_merchant_manual_order_idempotent',
      expect.objectContaining({
        p_idempotency_key: idemKey,
      })
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(409);
      expect(res.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
    }
  });
});
