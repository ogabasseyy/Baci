import { expect, it, jest } from '@jest/globals';
import { supabase } from '@/lib/supabase';
import { readOwnedOxygenOrder } from './owned-order';

jest.mock('@/lib/supabase', () => ({ supabase: { from: jest.fn() } }));

it('carries the owned tracking token on a covered order that is still unpaid', async () => {
  const orderId = 'aebdc237-5363-4e2b-b0ee-5be12ea9edab';
  const customerId = 'c434e49c-8a56-4a4f-82f7-2f4d0e165546';
  const merchantId = '3adf89f9-67ec-4dda-9037-e691eec1ff9b';
  const orderQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn(async () => ({
      data: {
        id: orderId,
        total: 1200,
        amount_paid: 1200,
        wallet_amount_used: 1200,
        payment_method: 'oxygen',
        payment_status: 'unpaid',
        shipping_status: 'pending',
        tracking_token: 'token-for-owned-order',
      },
      error: null,
    })),
  };
  const ledgerQuery = Object.assign(
    Promise.resolve({ data: [], error: null }),
    {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
    }
  );
  jest
    .mocked(supabase.from)
    .mockImplementation(
      (table: string) =>
        (table === 'orders' ? orderQuery : ledgerQuery) as never
    );

  await expect(
    readOwnedOxygenOrder(orderId, customerId, merchantId)
  ).rejects.toMatchObject({
    name: 'ZeroBalanceOxygenOrderError',
    orderId,
    trackingToken: 'token-for-owned-order',
  });
});
