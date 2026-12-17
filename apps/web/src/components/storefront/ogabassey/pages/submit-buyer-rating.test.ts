import { beforeEach, describe, expect, it, vi } from 'vitest';
import { submitBuyerRating } from './submit-buyer-rating';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));

const scope = {
  merchantId: 'merchant',
  customerId: 'buyer',
  merchantSlug: 'shop',
};
const product = { id: 'item', name: 'Phone', image: '/phone.jpg' };
const receipt = {
  id: 'review',
  product_id: 'item',
  rating: 4,
  status: 'pending',
  created_at: '2026-12-16T00:00:00Z',
};
describe('submitBuyerRating', () => {
  beforeEach(() => {
    rpc.mockReset();
  });
  it.each([
    0,
    2.5,
    6,
    Number.NaN,
  ])('rejects invalid score %s before issuing a request', async (rating) => {
    expect(await submitBuyerRating(scope, product, rating)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    null,
    { ...receipt, product_id: 'other' },
    { ...receipt, rating: 2 },
    { ...receipt, id: undefined },
    { ...receipt, status: 'fake' },
  ])('rejects missing or mismatched receipts', async (data) => {
    rpc.mockResolvedValue({ data, error: null });
    expect(await submitBuyerRating(scope, product, 4)).toBeNull();
  });
  it('returns only a successful receipt', async () => {
    rpc
      .mockResolvedValueOnce({ data: receipt, error: {} })
      .mockResolvedValueOnce({ data: receipt, error: null });
    expect(await submitBuyerRating(scope, product, 4)).toBeNull();
    expect(await submitBuyerRating(scope, product, 4)).toMatchObject(receipt);
  });
});
