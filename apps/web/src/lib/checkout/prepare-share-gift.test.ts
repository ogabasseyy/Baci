import { expect, it, vi } from 'vitest';
import { prepareShareGift } from './prepare-share-gift';

const input = {
  merchantSlug: 'ogabassey',
  merchantId: 'shop',
  currency: 'NGN',
  source: 'online_store',
  notes: null,
  requestedDiscountCode: '@ada',
  hasVoucherItem: false,
  requestedSavingsRedemption: false,
  bankCardOfferRequested: false,
  negotiatedDiscount: 0,
  payOnDelivery: true,
  hasCommittedOrder: false,
  items: [{ product_id: 'phone', price: 10.12, quantity: 2 }],
};
it.each([
  { notes: 'note' },
  { source: 'pos' },
  { hasVoucherItem: true },
  { requestedSavingsRedemption: true },
  { bankCardOfferRequested: true },
  { negotiatedDiscount: 1 },
])('rejects incompatible gifts before checking the catalog %j', async (change) => {
  const rpc = vi.fn();
  const result = await prepareShareGift({
    ...input,
    ...change,
    supabase: { rpc },
  });
  expect(result.response?.status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});
it('leaves ordinary codes and other stores alone', async () => {
  const rpc = vi.fn();
  for (const change of [
    { merchantSlug: 'other' },
    { requestedDiscountCode: 'SAVE' },
  ]) {
    expect(
      await prepareShareGift({ ...input, ...change, supabase: { rpc } })
    ).toEqual({ handle: null });
  }
  expect(rpc).not.toHaveBeenCalled();
});
it('distinguishes a failed catalog lookup from an ineligible gift', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: null, error: { message: 'private' } });
  const result = await prepareShareGift({ ...input, supabase: { rpc } });
  expect(result.response?.status).toBe(503);
  expect(await result.response?.json()).toEqual({
    code: 'discount_code_not_eligible',
    error: 'Unable to verify pay on delivery. Try again.',
  });
  expect(rpc).toHaveBeenCalledWith('share_gift_pod_eligible', {
    p_merchant: 'shop',
    p_currency: 'NGN',
    p_products: ['phone'],
    p_subtotal: 20.24,
  });
});
