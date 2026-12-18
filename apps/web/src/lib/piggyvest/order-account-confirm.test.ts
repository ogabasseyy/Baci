import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ finalize: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/payments/finalize-order-gateway-payment', () => ({
  finalizeOrderGatewayPayment: mocks.finalize,
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { confirmReceivedPiggyvestOrderPayments } from './order-account-confirm';

const request = {
  id: 'req-1',
  order_id: 'order-1',
  merchant_id: OGABASSEY_MERCHANT_ID,
  account_number: '1000000001',
  received_reference: 'pvb-ref-1',
  received_amount_kobo: 5000000,
  attempts: 0,
};

function fakeSupabase(
  requests: unknown[],
  options: {
    order?: Record<string, unknown>;
    rpcResult?: { data: unknown; error: unknown };
    existingTransaction?: Record<string, unknown> | null;
  } = {}
) {
  const updates: Record<string, unknown>[] = [];
  const queries: [string, unknown[]][] = [];
  const rpc = vi
    .fn()
    .mockResolvedValue(options.rpcResult ?? { data: 'txn-1', error: null });
  const from = vi.fn((table: string) => {
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    let byReference = false;
    Object.assign(chain, {
      select: self,
      eq: (column: string) => {
        if (column === 'gateway_reference') byReference = true;
        return chain;
      },
      lte: (...a: unknown[]) => {
        queries.push(['lte', a]);
        return chain;
      },
      order: (...a: unknown[]) => {
        queries.push(['order', a]);
        return chain;
      },
      update: (values: Record<string, unknown>) => {
        updates.push(values);
        return chain;
      },
      limit: () => Promise.resolve({ data: requests, error: null }),
      maybeSingle: () =>
        Promise.resolve({
          data: byReference
            ? (options.existingTransaction ?? null)
            : table === 'orders'
              ? {
                  id: 'order-1',
                  customer_email: 'a@b.test',
                  currency: 'NGN',
                  ...options.order,
                }
              : { id: 'txn-1', gateway_reference: 'pvb-ref-1', amount: 50000 },
          error: null,
        }),
      // biome-ignore lint/suspicious/noThenProperty: thenable query double
      then: (resolve: (v: unknown) => unknown) =>
        resolve({ data: null, error: null }),
    });
    return chain;
  });
  return { client: { from, rpc } as never, rpc, updates, queries };
}

beforeEach(() => vi.clearAllMocks());

it('creates a piggyvest transaction on the PiggyVest reference, finalizes, and marks paid', async () => {
  mocks.finalize.mockResolvedValue({ kind: 'completed' });
  const { client, rpc, updates } = fakeSupabase([request]);
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result).toEqual({ confirmed: 1, failed: 0, reviewed: 0 });
  expect(rpc).toHaveBeenCalledWith(
    'create_payment_transaction',
    expect.objectContaining({
      p_gateway: 'piggyvest',
      p_reference: 'pvb-ref-1',
      p_amount: 50000,
      p_platform_fee: 0,
    })
  );
  expect(mocks.finalize).toHaveBeenCalledWith(
    expect.objectContaining({ gateway: 'piggyvest', orderId: 'order-1' })
  );
  expect(updates).toContainEqual(
    expect.objectContaining({ status: 'paid', transaction_id: 'txn-1' })
  );
});

it('leaves a request received for retry when finalization fails transiently', async () => {
  mocks.finalize.mockResolvedValue({
    kind: 'completion_failed',
    error: new Error('x'),
  });
  const { client, updates } = fakeSupabase([request]);
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result.failed).toBe(1);
  expect(updates).toEqual([
    expect.objectContaining({ attempts: 1, last_error: expect.any(String) }),
  ]);
  expect(updates).not.toContainEqual(
    expect.objectContaining({ status: 'paid' })
  );
});

it('gates completion on the received amount so a raised total cannot be settled', async () => {
  mocks.finalize.mockResolvedValue({ kind: 'completed' });
  const { client } = fakeSupabase([request]);
  await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(mocks.finalize).toHaveBeenCalledWith(
    expect.objectContaining({ expectedOutstandingMinor: 5000000 })
  );
});

it('moves a request to review, never paid, when the order total was raised after reservation', async () => {
  mocks.finalize.mockResolvedValue({
    kind: 'completion_failed',
    error: {
      error_code: 'BALANCE_CHANGED',
      expected_outstanding_minor: 5000000,
      live_outstanding_minor: 7000000,
    },
  });
  const { client, updates } = fakeSupabase([request]);
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result).toEqual({ confirmed: 0, failed: 0, reviewed: 1 });
  expect(updates).toContainEqual(expect.objectContaining({ status: 'review' }));
  expect(updates).not.toContainEqual(
    expect.objectContaining({ status: 'paid' })
  );
});

it('keeps a request received while a paid-order side effect is still owed', async () => {
  mocks.finalize.mockResolvedValue({
    kind: 'completed',
    sideEffectsIncomplete: true,
  });
  const { client, updates } = fakeSupabase([request]);
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result).toEqual({ confirmed: 0, failed: 1, reviewed: 0 });
  expect(updates).not.toContainEqual(
    expect.objectContaining({ status: 'paid' })
  );
  expect(updates).toContainEqual(expect.objectContaining({ attempts: 1 }));
});

it('sends a non-Ogabassey request to review without creating a transaction', async () => {
  const { client, rpc, updates } = fakeSupabase([
    { ...request, merchant_id: 'other-merchant' },
  ]);
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result.reviewed).toBe(1);
  expect(rpc).not.toHaveBeenCalled();
  expect(updates).toContainEqual(expect.objectContaining({ status: 'review' }));
});

it('stops picking new requests once the deadline has passed', async () => {
  const { client, rpc } = fakeSupabase([request]);
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
    deadlineMs: Date.now() - 1,
  });
  expect(result).toEqual({ confirmed: 0, failed: 0, reviewed: 0 });
  expect(rpc).not.toHaveBeenCalled();
});

it('only queries received requests for the Ogabassey merchant', async () => {
  const eq = vi.fn();
  const chain: Record<string, unknown> = {};
  Object.assign(chain, {
    select: () => chain,
    eq: (...a: unknown[]) => {
      eq(...a);
      return chain;
    },
    lte: () => chain,
    order: () => chain,
    limit: () => Promise.resolve({ data: [], error: null }),
  });
  await confirmReceivedPiggyvestOrderPayments({
    supabase: { from: () => chain } as never,
    scheduleAfter: vi.fn(),
  });
  expect(eq).toHaveBeenCalledWith('status', 'received');
  expect(eq).toHaveBeenCalledWith('merchant_id', OGABASSEY_MERCHANT_ID);
});

it('selects only requests that are due, soonest first, so a failing request cannot starve newer ones', async () => {
  mocks.finalize.mockResolvedValue({
    kind: 'completion_failed',
    error: new Error('x'),
  });
  const { client, queries, updates } = fakeSupabase([request]);
  await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(queries).toContainEqual([
    'lte',
    ['next_attempt_at', expect.any(String)],
  ]);
  expect(queries).toContainEqual([
    'order',
    ['next_attempt_at', { ascending: true }],
  ]);
  // The failed request leaves the due window by a growing delay.
  const retry = updates.find((u) => 'next_attempt_at' in u);
  expect(retry).toMatchObject({ attempts: 1 });
  expect(Date.parse(String(retry?.next_attempt_at))).toBeGreaterThan(
    Date.now()
  );
});

it('backs off exponentially with the failure count', async () => {
  mocks.finalize.mockResolvedValue({
    kind: 'completion_failed',
    error: new Error('x'),
  });
  const { client, updates } = fakeSupabase([{ ...request, attempts: 4 }]);
  await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  const retry = updates.find((u) => 'next_attempt_at' in u);
  const minutes =
    (Date.parse(String(retry?.next_attempt_at)) - Date.now()) / 60_000;
  expect(retry).toMatchObject({ attempts: 5 });
  expect(minutes).toBeGreaterThan(15);
  expect(minutes).toBeLessThanOrEqual(16);
});

it('holds a request for review once it has failed the attempt cap', async () => {
  mocks.finalize.mockResolvedValue({
    kind: 'completion_failed',
    error: new Error('x'),
  });
  const { client, updates } = fakeSupabase([{ ...request, attempts: 9 }]);
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result).toEqual({ confirmed: 0, failed: 0, reviewed: 1 });
  expect(updates).toContainEqual(
    expect.objectContaining({ attempts: 10, status: 'review' })
  );
});

it('sends a deterministic transaction refusal straight to review', async () => {
  const { client, updates } = fakeSupabase([request], {
    rpcResult: { data: null, error: { message: 'order_not_found' } },
  });
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result).toEqual({ confirmed: 0, failed: 0, reviewed: 1 });
  expect(updates).toContainEqual(expect.objectContaining({ status: 'review' }));
  expect(mocks.finalize).not.toHaveBeenCalled();
});

it('retries an unrecognised transaction failure instead of reviewing it', async () => {
  const { client, updates } = fakeSupabase([request], {
    rpcResult: { data: null, error: { message: 'connection reset' } },
  });
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result.failed).toBe(1);
  expect(updates).not.toContainEqual(
    expect.objectContaining({ status: 'review' })
  );
});

it('sends a REDVAULT order to review without creating a transaction', async () => {
  const { client, rpc, updates } = fakeSupabase([request], {
    order: { payment_method: 'uba_redvault' },
  });
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result.reviewed).toBe(1);
  expect(rpc).not.toHaveBeenCalled();
  expect(updates).toContainEqual(expect.objectContaining({ status: 'review' }));
});

it('sends a deterministic REDVAULT capture refusal to review, not a retry loop', async () => {
  mocks.finalize.mockResolvedValue({
    kind: 'capture_hold_failed',
    error: new Error('redvault_capture_transaction_mismatch'),
  });
  const { client, updates } = fakeSupabase([request]);
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result.reviewed).toBe(1);
  expect(updates).toContainEqual(expect.objectContaining({ status: 'review' }));
});

it('bugfix: a retry after the order was paid reuses the existing transaction instead of reserving again', async () => {
  mocks.finalize.mockResolvedValue({ kind: 'completed' });
  const { client, rpc, updates } = fakeSupabase([request], {
    existingTransaction: {
      id: 'txn-1',
      order_id: 'order-1',
      amount: 50000,
      gateway: 'piggyvest',
    },
    // A paid order makes create_payment_transaction refuse with amount_invalid.
    rpcResult: { data: null, error: { message: 'amount_invalid' } },
  });
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result).toEqual({ confirmed: 1, failed: 0, reviewed: 0 });
  expect(rpc).not.toHaveBeenCalled();
  expect(updates).toContainEqual(
    expect.objectContaining({ status: 'paid', transaction_id: 'txn-1' })
  );
});

it.each([
  ['another order', { order_id: 'order-2' }],
  ['another amount', { amount: 49999 }],
  ['another gateway', { gateway: 'paystack' }],
])('sends a request to review when the reference already belongs to %s', async (_label, change) => {
  const { client, rpc, updates } = fakeSupabase([request], {
    existingTransaction: {
      id: 'txn-9',
      order_id: 'order-1',
      amount: 50000,
      gateway: 'piggyvest',
      ...change,
    },
  });
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result).toEqual({ confirmed: 0, failed: 0, reviewed: 1 });
  expect(rpc).not.toHaveBeenCalled();
  expect(mocks.finalize).not.toHaveBeenCalled();
  expect(updates).toContainEqual(expect.objectContaining({ status: 'review' }));
});

it('bugfix: a GIGL order with checkout-prepaid shipping goes to review instead of being marked paid', async () => {
  mocks.finalize.mockResolvedValue({ kind: 'completed' });
  const { client, rpc, updates } = fakeSupabase([request], {
    order: {
      shipping_provider: 'GIGL',
      shipping_funding_source: 'customer_checkout',
      shipping_platform_retained_amount: 2500,
    },
  });
  const result = await confirmReceivedPiggyvestOrderPayments({
    supabase: client,
    scheduleAfter: vi.fn(),
  });
  expect(result).toEqual({ confirmed: 0, failed: 0, reviewed: 1 });
  expect(rpc).not.toHaveBeenCalled();
  expect(mocks.finalize).not.toHaveBeenCalled();
  expect(updates).toContainEqual(expect.objectContaining({ status: 'review' }));
});
