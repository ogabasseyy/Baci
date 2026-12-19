import { expect, it, vi } from 'vitest';
import { loadDirectKoraBinding } from './direct-kora-binding';

const reference = 'BAC-OGK-EXAMPLE';
const row = {
  id: 'tx',
  gateway: 'korapay',
  transaction_type: 'payment',
  currency: 'NGN',
  order_id: 'order',
  merchant_id: 'merchant',
  amount: '5000',
  gateway_reference: reference,
};
function load(data: unknown, error: unknown = null) {
  const query = {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data, error }),
  };
  return loadDirectKoraBinding(query as never, reference);
}
it('returns the stored binding and transaction', async () => {
  expect(await load(row)).toMatchObject({
    ok: true,
    binding: { merchantId: 'merchant', orderId: 'order', amount: 5000 },
    transaction: { gateway_reference: reference },
  });
});
it.each([
  { currency: 'USD' },
  { order_id: null },
  { transaction_type: 'deposit' },
  { gateway: 'paystack' },
  { gateway_reference: 'other' },
])('rejects inconsistent binding %j', async (patch) => {
  expect(await load({ ...row, ...patch })).toMatchObject({
    ok: false,
    status: 400,
  });
});
it('keeps unavailable transactions retryable', async () => {
  expect(await load(null)).toMatchObject({ ok: false, status: 503 });
  expect(await load(row, new Error())).toMatchObject({
    ok: false,
    status: 503,
  });
});
