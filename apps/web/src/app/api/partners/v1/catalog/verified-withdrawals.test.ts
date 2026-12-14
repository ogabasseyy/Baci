import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { allWithdrawalsVerified } from './verified-withdrawals';

const { lookup, merchant } = vi.hoisted(() => ({
  lookup: vi.fn(),
  merchant: vi.fn(),
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({
    from: () => ({
      select: () => ({ eq: merchant.mockReturnValue({ in: lookup }) }),
    }),
  }),
}));
const binding = {
  productId: 'p',
  variantId: 'v',
  listingId: 'a',
  condition: 'new' as const,
};
const key = (id: string) => ({
  fingerprint: createHash('sha256').update(`m:${id}`).digest('hex'),
});

it('requires exact merchant and variant or parent evidence for every missing binding', async () => {
  lookup.mockResolvedValue({ data: [key('variant:p:v')], error: null });
  expect(await allWithdrawalsVerified('m', [binding])).toBe(true);
  expect(merchant).toHaveBeenCalledWith('merchant_id', 'm');
  expect(
    await allWithdrawalsVerified('m', [
      binding,
      { ...binding, variantId: 'other' },
    ])
  ).toBe(false);
  expect(await allWithdrawalsVerified('other', [binding])).toBe(false);
  expect(
    await allWithdrawalsVerified('m', [{ ...binding, productId: 'other' }])
  ).toBe(false);
  expect(
    await allWithdrawalsVerified('m', [
      { ...binding, variantId: undefined, offerId: 'v' },
    ])
  ).toBe(false);
  lookup.mockResolvedValue({ data: [key('product:p')], error: null });
  expect(
    await allWithdrawalsVerified('m', [
      binding,
      { ...binding, variantId: 'other' },
    ])
  ).toBe(true);
});
it('refuses missing or unreadable evidence', async () => {
  lookup.mockResolvedValue({ data: [], error: null });
  expect(await allWithdrawalsVerified('m', [binding])).toBe(false);
  lookup.mockResolvedValue({
    data: [key('variant:p:v')],
    error: { message: 'fail' },
  });
  await expect(allWithdrawalsVerified('m', [binding])).rejects.toThrow();
});

it('checks the final batch even when the first forty withdrawals are verified', async () => {
  lookup
    .mockResolvedValueOnce({ data: [key('product:p')], error: null })
    .mockResolvedValueOnce({ data: [], error: null });
  const items = Array.from({ length: 41 }, (_, i) => ({
    ...binding,
    variantId: String(i),
  }));
  expect(await allWithdrawalsVerified('m', items)).toBe(false);
});
