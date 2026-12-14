import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { allWithdrawalsVerified } from './verified-withdrawals';

const { lookup, sign } = vi.hoisted(() => ({
  lookup: vi.fn(),
  sign: vi.fn(() => ({ signature: 'synthetic' })),
}));
vi.mock('@/lib/shipping/shipping-quote-route-proof', () => ({
  createShippingQuoteRouteProof: sign,
}));
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => ({ rpc: lookup }),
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
  lookup.mockResolvedValue({ data: [key('variant:p:v:new')], error: null });
  expect(await allWithdrawalsVerified('m', [binding])).toBe(true);
  expect(sign).toHaveBeenCalledWith({
    merchantId: 'm',
    subjectId: 'm',
    action: 'read_crossrem_catalog_withdrawals',
    payload: {
      fingerprints: [
        key('product-v2:p').fingerprint,
        key('variant:p:v:new').fingerprint,
      ],
    },
  });
  expect(lookup).toHaveBeenCalledWith('read_crossrem_catalog_withdrawals', {
    p_merchant_id: 'm',
    p_route_proof: { signature: 'synthetic' },
  });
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
  lookup.mockResolvedValue({ data: [key('product-v2:p')], error: null });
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
    data: [key('variant:p:v:new')],
    error: { message: 'fail' },
  });
  await expect(allWithdrawalsVerified('m', [binding])).rejects.toThrow();
});

it('checks the final batch even when the first forty withdrawals are verified', async () => {
  lookup
    .mockResolvedValueOnce({ data: [key('product-v2:p')], error: null })
    .mockResolvedValueOnce({ data: [], error: null });
  const items = Array.from({ length: 41 }, (_, i) => ({
    ...binding,
    variantId: String(i),
  }));
  expect(await allWithdrawalsVerified('m', items)).toBe(false);
});

it('rejects condition changes and reassigned identities without exact evidence', async () => {
  const offer = { ...binding, variantId: undefined, offerId: 'v' };
  for (const [item, kind] of [
    [binding, 'variant'],
    [offer, 'offer'],
  ] as const) {
    lookup.mockResolvedValue({ data: [key(`${kind}:p:v:new`)], error: null });
    expect(await allWithdrawalsVerified('m', [item])).toBe(true);
    expect(
      await allWithdrawalsVerified('m', [{ ...item, condition: 'open_box' }])
    ).toBe(false);
    expect(
      await allWithdrawalsVerified('m', [{ ...item, productId: 'another' }])
    ).toBe(false);
    lookup.mockResolvedValue({
      data: [key(`${kind}:p:v`), key('product:p')],
      error: null,
    });
    expect(await allWithdrawalsVerified('m', [item])).toBe(false);
  }
});
