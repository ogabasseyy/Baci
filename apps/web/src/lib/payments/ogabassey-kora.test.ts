import { afterEach, describe, expect, it, vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { ogabasseyKora } from './ogabassey-kora';

const reference = 'BAC-OGK-ABCDEFGHIJKL-0bafe22156d2698c';
const order = {
  merchantId: OGABASSEY_MERCHANT_ID,
  orderId: 'order-1',
  amount: 5000,
};
const charge = {
  reference,
  amount: 5000,
  currency: 'NGN',
  status: 'success',
  fee: 25,
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe('Ogabassey direct Kora checkout', () => {
  it('rejects a different merchant, order or missing dedicated key before calling Kora', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('KORAPAY_SECRET_KEY', 'platform');
    vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', 'dedicated');
    for (const binding of [
      { ...order, merchantId: 'other' },
      { ...order, orderId: 'other' },
      undefined,
    ])
      expect((await ogabasseyKora.verify(reference, binding)).success).toBe(
        false
      );
    vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', '');
    expect((await ogabasseyKora.verify(reference, order)).success).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('reconciles existing charges after checkout is disabled without falling back to platform keys', async () => {
    vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', 'dedicated');
    vi.stubEnv('OGABASSEY_KORAPAY_DIRECT_NO_PLATFORM_FEE', 'false');
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        status: true,
        data: {
          ...charge,
          amount: '5000.00',
          amount_paid: '5000.00',
          fee: '25.00',
          customer: { name: 'Private' },
        },
      })
    );
    vi.stubGlobal('fetch', fetch);
    expect(await ogabasseyKora.verify(reference, order)).toEqual({
      success: true,
      data: charge,
    });
    expect(fetch).toHaveBeenCalledWith(
      `https://api.korapay.com/merchant/api/v1/charges/${reference}`,
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer dedicated' }),
        redirect: 'error',
      })
    );
  });
  it.each([
    { reference: 'other' },
    { currency: 'KES' },
    { amount: 4999.99 },
    { amount_paid: '4999.99' },
    { amount_paid: null },
    { amount_accepted: '4999.99' },
    { fee: '' },
    { fee: '2e3' },
    { fee: -1 },
    { fee: undefined },
    { fee: 5001 },
    { status: 'pending' },
  ])('rejects unconfirmed or inconsistent evidence %j', async (change) => {
    vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', 'dedicated');
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ status: true, data: { ...charge, ...change } })
        )
    );
    expect((await ogabasseyKora.verify(reference, order)).success).toBe(false);
  });
});
it('never routes a different merchant to Ogabassey or falls back to Baci while explicitly paused', () => {
  vi.stubEnv('OGABASSEY_KORAPAY_DIRECT_NO_PLATFORM_FEE', 'false');
  vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', '');
  vi.stubEnv('KORAPAY_SECRET_KEY', 'platform');
  expect(ogabasseyKora.selected(order.merchantId)).toBe(true);
  expect(ogabasseyKora.ready()).toBe(false);
  vi.stubEnv('OGABASSEY_KORAPAY_DIRECT_NO_PLATFORM_FEE', 'true');
  vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', 'platform');
  expect(ogabasseyKora.ready()).toBe(false);
  vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', 'dedicated');
  expect(ogabasseyKora.ready()).toBe(true);
  expect(ogabasseyKora.selected('other')).toBe(false);
});

it('reserves Ogabassey even if both dedicated settings are missing', () => {
  vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', undefined);
  vi.stubEnv('OGABASSEY_KORAPAY_DIRECT_NO_PLATFORM_FEE', undefined);
  vi.stubEnv('KORAPAY_SECRET_KEY', 'platform');
  expect(ogabasseyKora.selected(order.merchantId)).toBe(true);
  expect(ogabasseyKora.ready()).toBe(false);
});

it.each([
  ['failed', true],
  ['cancelled', true],
  ['abandoned', true],
  ['other', false],
] as const)('binds terminal outcome %s to this charge', async (status, valid) => {
  vi.stubEnv('OGABASSEY_KORAPAY_SECRET_KEY', 'dedicated');
  const data = { reference, amount: 5000, currency: 'NGN', status };
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ status: true, data }))
  );
  const result = await ogabasseyKora.verify(reference, order);
  expect(result.success).toBe(valid);
  if (valid) expect(result).toEqual({ success: true, data });
});
