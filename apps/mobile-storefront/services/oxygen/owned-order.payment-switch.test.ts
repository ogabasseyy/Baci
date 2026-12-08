import { supabase } from '@/lib/supabase';
import { readOwnedOxygenOrder } from './owned-order';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));

const orderId = 'aebdc237-5363-4e2b-b0ee-5be12ea9edab';
const customerId = 'c434e49c-8a56-4a4f-82f7-2f4d0e165546';
const merchantId = '3adf89f9-67ec-4dda-9037-e691eec1ff9b';

function createEmptyChain() {
  interface Chain extends Promise<{ data: unknown[]; error: null }> {
    select: jest.Mock<Chain>;
    eq: jest.Mock<Chain>;
  }
  const chain: Chain = Object.assign(
    Promise.resolve({ data: [], error: null }),
    {
      select: jest.fn((): Chain => chain),
      eq: jest.fn((): Chain => chain),
    }
  );
  return chain;
}

it('returns tracking_token, currency, customer_name, and customer_phone for saved-order payment switching', async () => {
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({
      data: {
        id: orderId,
        order_number: 'ORD-7712',
        total: 198000,
        currency: 'NGN',
        customer_email: 'ada@example.test',
        customer_name: 'Ada Lovelace',
        customer_phone: '08012345678',
        tracking_token: 'trk_order_7712',
        payment_method: 'oxygen',
        payment_status: 'unpaid',
        shipping_status: 'pending',
      },
      error: null,
    }),
  };

  jest.mocked(supabase.from).mockImplementation((table: string) => {
    if (
      table === 'customer_wallet_transactions' ||
      table === 'customer_savings_redemptions'
    ) {
      return createEmptyChain() as never;
    }
    return query as never;
  });

  await expect(
    readOwnedOxygenOrder(orderId, customerId, merchantId)
  ).resolves.toMatchObject({
    id: orderId,
    order_number: 'ORD-7712',
    currency: 'NGN',
    customer_email: 'ada@example.test',
    customer_name: 'Ada Lovelace',
    customer_phone: '08012345678',
    tracking_token: 'trk_order_7712',
    payableTotal: 198000,
  });

  expect(query.select).toHaveBeenCalledWith(
    expect.stringContaining('tracking_token')
  );
  expect(query.select).toHaveBeenCalledWith(
    expect.stringContaining('customer_phone')
  );
});
