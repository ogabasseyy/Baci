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
};

function fakeSupabase(requests: unknown[]) {
  const updates: Record<string, unknown>[] = [];
  const rpc = vi.fn().mockResolvedValue({ data: 'txn-1', error: null });
  const from = vi.fn((table: string) => {
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    Object.assign(chain, {
      select: self,
      eq: self,
      order: self,
      update: (values: Record<string, unknown>) => {
        updates.push(values);
        return chain;
      },
      limit: () => Promise.resolve({ data: requests, error: null }),
      maybeSingle: () =>
        Promise.resolve({
          data:
            table === 'orders'
              ? { id: 'order-1', customer_email: 'a@b.test', currency: 'NGN' }
              : { id: 'txn-1', gateway_reference: 'pvb-ref-1', amount: 50000 },
          error: null,
        }),
      // biome-ignore lint/suspicious/noThenProperty: thenable query double
      then: (resolve: (v: unknown) => unknown) =>
        resolve({ data: null, error: null }),
    });
    return chain;
  });
  return { client: { from, rpc } as never, rpc, updates };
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
  expect(updates).toEqual([]);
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
