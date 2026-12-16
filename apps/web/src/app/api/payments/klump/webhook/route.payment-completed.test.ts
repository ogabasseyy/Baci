import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureServerEvent: vi.fn(),
  createAdminClient: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('@/lib/posthog/server', () => ({
  captureServerEvent: (...args: unknown[]) => mocks.captureServerEvent(...args),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('@/lib/klump-payment-notifications', () => ({
  notifyKlumpPaidOrder: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mocks.createAdminClient(),
}));

vi.mock('next/server', async () => {
  type NextServerModule = typeof import('next/server');
  const actual = (await vi.importActual('next/server')) as NextServerModule;
  return {
    ...actual,
    after: (cb: () => void | Promise<void>) => {
      void Promise.resolve(cb()).catch(() => undefined);
    },
  };
});

import { POST } from './route';

function makeChain<T>(result: T) {
  return {
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue(result),
    neq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue(result),
    update: vi.fn().mockReturnThis(),
  };
}

function makeRequest(payload: Record<string, unknown>) {
  const rawBody = JSON.stringify(payload);
  const webhookSecret = process.env.KLUMP_SECRET_KEY ?? '';
  const sig = createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  return new NextRequest('https://usebaci.com/api/payments/klump/webhook', {
    body: rawBody,
    headers: {
      'Content-Type': 'application/json',
      'X-Klump-Signature': sig,
      'X-Klump-Webhook-Id': 'wh-1',
    },
    method: 'POST',
  });
}

function setupSupabase({
  updatedOrder = {
    ad_tracking: { posthog_distinct_id: 'ph-klump-anon-1' },
    cancelled_at: null,
    created_at: '2026-12-16T08:00:00.000Z',
    currency: 'NGN',
    customer_id: 'cust-klump-1',
    customer_name: 'Ada Buyer',
    external_source: null,
    id: 'order-klump-1',
    import_job_id: null,
    merchant_id: 'merchant-1',
    order_number: 'ORD-KL-1',
    payment_method: 'klump',
    payment_status: 'paid',
    recorded_by_user_id: null,
    shipping_funding_source: null,
    shipping_platform_retained_amount: null,
    shipping_provider: null,
    shipping_status: 'processing',
    source: 'online_store',
    total: 80000,
    updated_at: '2026-12-16T08:12:00.000Z',
  } as Record<string, unknown> | null,
  existingOrder = {
    id: 'order-klump-1',
    merchant_id: 'merchant-1',
    payment_status: 'paid',
    shipping_status: 'processing',
  } as Record<string, unknown>,
  inventoryError = null as unknown,
} = {}) {
  const txSelectChain = makeChain({
    data: {
      amount: '80000',
      currency: 'NGN',
      gateway_reference: 'BAC-KLUMP-1',
      id: 'tx-1',
      merchant_amount: null,
      merchant_id: 'merchant-1',
      metadata: {},
      order_id: 'order-klump-1',
      platform_fee: null,
      status: 'pending',
    },
    error: null,
  });

  const orderSelectChain = makeChain({
    data: { payment_status: 'pending', shipping_status: 'pending' },
    error: null,
  });
  let selectCalls = 0;
  const ordersTable = {
    select: vi.fn(() => {
      selectCalls += 1;
      return selectCalls === 1
        ? orderSelectChain
        : makeChain({ data: existingOrder, error: null });
    }),
    update: vi.fn(() => makeChain({ data: updatedOrder, error: null })),
  };

  mocks.createAdminClient.mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === 'transactions') {
        return {
          select: vi.fn(() => txSelectChain),
          update: vi.fn(() => makeChain({ data: { id: 'tx-1' }, error: null })),
        };
      }
      if (table === 'orders') return ordersTable;
      if (table === 'reconciliation_review') {
        return {
          insert: vi.fn().mockResolvedValue({ data: null, error: null }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
    rpc: vi.fn((name: string) => {
      if (name === 'confirm_order_inventory_reservations') {
        const res = inventoryError
          ? { data: null, error: inventoryError }
          : { data: { current_status: 'claimed', we_won: true }, error: null };
        return Object.assign(Promise.resolve(res), {
          single: () => Promise.resolve(res),
        });
      }
      return Promise.resolve({ data: null, error: null });
    }),
  });
}

const klumpPayload = {
  data: {
    amount: 80000,
    currency: 'NGN',
    id: 'klump-tx-9',
    is_live: true,
    merchant_reference: 'BAC-KLUMP-1',
    status: 'successful',
  },
  event: 'klump.payment.transaction.successful',
};

describe('POST /api/payments/klump/webhook payment_completed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('KLUMP_WEBHOOK_SECRET', 'klump-secret');
    vi.stubEnv('KLUMP_SECRET_KEY', 'klump-secret');
    mocks.captureServerEvent.mockResolvedValue(true);
    mocks.fetch.mockResolvedValue({
      json: async () => ({
        data: {
          amount: 80000,
          currency: 'NGN',
          id: 'klump-tx-9',
          status: 'successful',
        },
        status: true,
      }),
      ok: true,
    });
    vi.stubGlobal('fetch', mocks.fetch);
  });

  it('emits payment_completed when Klump transitions order to paid and confirms inventory', async () => {
    setupSupabase();

    const res = await POST(makeRequest(klumpPayload));

    expect(res.status).toBe(200);
    expect(mocks.captureServerEvent).toHaveBeenCalledExactlyOnceWith(
      'payment_completed',
      expect.objectContaining({
        $insert_id: 'payment_completed:order-klump-1',
        order_id: 'order-klump-1',
        payment_intent: 'installments',
        payment_method: 'klump',
        payment_status: 'paid',
        reference: 'BAC-KLUMP-1',
        total: 80000,
      }),
      'ph-klump-anon-1',
      expect.any(String),
      new Date('2026-12-16T08:12:00.000Z')
    );
  });

  it('does not emit on already-paid replay (updatedOrder null) or when inventory confirmation fails', async () => {
    setupSupabase({ updatedOrder: null });
    const replayRes = await POST(makeRequest(klumpPayload));
    expect(replayRes.status).toBe(200);
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();

    setupSupabase({ inventoryError: new Error('db failure') });
    const invFailRes = await POST(makeRequest(klumpPayload));
    expect(invFailRes.status).toBe(500);
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();
  });
});
