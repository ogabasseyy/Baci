import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureServerEvent: vi.fn(),
  createServiceClient: vi.fn(),
  ensurePaidOrderInventoryConfirmed: vi.fn(),
  rollbackOrderStatusAfterInventoryConfirmationFailure: vi.fn(),
  resolveCreditDirectConfirmationReview: vi.fn(),
}));

vi.mock('next/server', async () => {
  const actual = await vi.importActual('next/server');
  return {
    ...actual,
    after: vi.fn((cb: () => void | Promise<void>) => {
      void Promise.resolve(cb()).catch(() => undefined);
    }),
  };
});

vi.mock('@/lib/posthog/server', () => ({
  captureServerEvent: (...args: unknown[]) => mocks.captureServerEvent(...args),
}));

vi.mock('@/lib/credit-direct', () => ({
  calculateMerchantAmount: vi.fn(() => 49000),
  calculatePlatformFee: vi.fn(() => 1000),
  getWebhookSecret: vi.fn(() => 'webhook_secret'),
  parseWebhookPayload: vi.fn((body: unknown) => body),
  verifyWebhookSignature: vi.fn(() => true),
}));

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: mocks.createServiceClient,
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    from: vi.fn(() => ({
      insert: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
  })),
}));

vi.mock(
  '@/lib/payments/ensure-paid-order-inventory-confirmed',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    ensurePaidOrderInventoryConfirmed: mocks.ensurePaidOrderInventoryConfirmed,
    rollbackOrderStatusAfterInventoryConfirmationFailure:
      mocks.rollbackOrderStatusAfterInventoryConfirmationFailure,
  })
);

vi.mock('@/lib/payments/file-inventory-confirmation-review', () => ({
  fileInventoryConfirmationFailureReview: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/payments/resolve-credit-direct-confirmation-review', () => ({
  resolveCreditDirectConfirmationReview:
    mocks.resolveCreditDirectConfirmationReview,
}));

vi.mock('@/lib/expo-push', () => ({
  notifyNewOrder: vi.fn().mockResolvedValue(undefined),
  notifyPaymentReceived: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/zeptomail', () => ({
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { POST } from './route';

function makeRequest(payload: Record<string, unknown>) {
  return new NextRequest(
    'https://usebaci.com/api/payments/credit-direct/webhook',
    {
      body: JSON.stringify(payload),
      headers: {
        'Content-Type': 'application/json',
        'svix-id': 'msg-1',
        'svix-signature': 'sig',
        'svix-timestamp': '1700000000',
      },
      method: 'POST',
    }
  );
}

function makeOrder(overrides: Record<string, unknown> = {}) {
  return {
    amount_paid: 0,
    created_at: '2026-12-16T08:00:00.000Z',
    currency: 'NGN',
    customer_email: 'ada@example.com',
    customer_id: 'cust-cd-1',
    customer_name: 'Ada Buyer',
    id: 'order-cd-1',
    merchant_id: 'merchant-1',
    notes: JSON.stringify({
      creditDirectSessionId: 'session-1',
      creditDirectSignedAmount: 50000,
      creditDirectTransactionId: 'txn-cd-1',
    }),
    order_number: 'ORD-CD-1',
    payment_method: 'credit_direct',
    payment_status: 'pending',
    shipping_status: 'pending',
    source: 'online_store',
    total: 50000,
    updated_at: '2026-12-16T08:00:00.000Z',
    wallet_amount_used: 0,
    ...overrides,
  };
}

function mockSupabase(
  order: Record<string, unknown>,
  options: { updateResult?: Record<string, unknown> | null } = {}
) {
  const orderChain = {
    eq: vi.fn().mockReturnThis(),
    ilike: vi.fn().mockResolvedValue({ data: [order], error: null }),
    in: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data:
        options.updateResult === undefined
          ? {
              cancelled_at: null,
              id: order.id,
              payment_status: 'paid',
              shipping_status: 'pending',
            }
          : options.updateResult,
      error: null,
    }),
    neq: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data: order, error: null }),
    update: vi.fn().mockReturnThis(),
  };

  orderChain.in.mockImplementation((col: string) => {
    if (col === 'payment_method') {
      return {
        ilike: vi.fn().mockResolvedValue({ data: [order], error: null }),
      };
    }
    return orderChain;
  });

  const txChain = {
    eq: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST116' } })
      .mockResolvedValue({ data: { id: 'tx-row-1' }, error: null }),
  };

  mocks.createServiceClient.mockReturnValue({
    from: vi.fn((table: string) => {
      if (table === 'orders') return orderChain;
      if (table === 'transactions') return txChain;
      throw new Error(`Unexpected table: ${table}`);
    }),
  });
}

const customerPayload = {
  checkoutCustomer: { firstName: 'Ada', lastName: 'Buyer' },
  checkoutTransactionId: 'txn-cd-1',
  eventType: 'Checkout_Customer_Payment_Completed',
  metaData: 'order-cd-1',
  products: [{ productAmount: 50000, productId: 'p1', productName: 'Item' }],
  timeStamp: '2026-12-16T08:05:00.000Z',
};

const merchantPayload = {
  ...customerPayload,
  eventType: 'Checkout_Merchant_Payment_Completed',
  timeStamp: '2026-12-16T09:00:00.000Z',
};

describe('POST /api/payments/credit-direct/webhook payment_completed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.captureServerEvent.mockResolvedValue(true);
    mocks.ensurePaidOrderInventoryConfirmed.mockResolvedValue(undefined);
    mocks.resolveCreditDirectConfirmationReview.mockResolvedValue(true);
  });

  it('emits payment_completed with persisted ad_tracking.posthog_distinct_id when customer BNPL checkout is approved', async () => {
    mockSupabase(
      makeOrder({ ad_tracking: { posthog_distinct_id: 'ph-cd-anon-1' } })
    );

    const res = await POST(makeRequest(customerPayload));

    expect(res.status).toBe(200);
    expect(mocks.captureServerEvent).toHaveBeenCalledExactlyOnceWith(
      'payment_completed',
      expect.objectContaining({
        $insert_id: 'payment_completed:order-cd-1',
        order_id: 'order-cd-1',
        payment_intent: 'installments',
        payment_method: 'credit_direct',
        payment_status: 'paid',
        reference: 'txn-cd-1',
        total: 50000,
      }),
      'ph-cd-anon-1',
      expect.any(String),
      new Date('2026-12-16T08:05:00.000Z')
    );
  });

  it('does not re-emit when customer webhook replays after bnpl_approved or when inventory fails', async () => {
    mockSupabase(makeOrder({ payment_status: 'bnpl_approved' }));
    await POST(makeRequest(customerPayload));
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();

    mocks.captureServerEvent.mockClear();
    mockSupabase(makeOrder());
    mocks.ensurePaidOrderInventoryConfirmed.mockRejectedValueOnce(
      new Error('inventory_lock_failed')
    );
    const failedRes = await POST(makeRequest(customerPayload));
    expect(failedRes.status).toBe(500);
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();
  });

  it('suppresses duplicate emission on merchant payout after bnpl_approved, but emits on direct pending->paid settlement', async () => {
    mockSupabase(makeOrder({ payment_status: 'bnpl_approved' }));
    await POST(makeRequest(merchantPayload));
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();

    mockSupabase(makeOrder({ payment_status: 'pending' }));
    const res = await POST(makeRequest(merchantPayload));
    expect(res.status).toBe(200);
    expect(mocks.captureServerEvent).toHaveBeenCalledExactlyOnceWith(
      'payment_completed',
      expect.objectContaining({
        order_id: 'order-cd-1',
        payment_intent: 'installments',
        payment_method: 'credit_direct',
        payment_status: 'paid',
      }),
      'order:order-cd-1',
      expect.any(String),
      new Date('2026-12-16T09:00:00.000Z')
    );
  });

  it('skips payment_completed on Checkout_Customer_Payment_Completed when order.cancelled_at is set', async () => {
    mockSupabase(
      makeOrder({
        cancelled_at: '2026-12-16T08:02:00.000Z',
        payment_status: 'pending',
      })
    );

    const res = await POST(makeRequest(customerPayload));

    expect(res.status).toBe(200);
    expect(mocks.captureServerEvent).not.toHaveBeenCalled();
  });
});
