import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadBuyerRatings } from './load-buyer-ratings';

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
const getOrders = vi.fn();

describe('private buyer ratings', () => {
  beforeEach(() => {
    rpc.mockReset();
    vi.stubGlobal(
      'fetch',
      getOrders.mockReset().mockResolvedValue(
        Response.json({
          orders: [
            {
              items: [
                {
                  product_id: product.id,
                  name: product.name,
                  image_url: product.image,
                },
              ],
            },
          ],
        })
      )
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('matches order details to private receipts without a URL email', async () => {
    rpc.mockResolvedValue({ data: [receipt], error: null });
    const data = await loadBuyerRatings(scope);
    expect(data.reviews[0].products).toEqual({
      name: product.name,
      images: [product.image],
    });
    expect(getOrders).toHaveBeenCalledWith(
      '/api/storefront/orders?merchantSlug=shop',
      { cache: 'no-store' }
    );
  });
  it('reports order failures', async () => {
    getOrders.mockResolvedValue(new Response(null, { status: 401 }));
    rpc.mockResolvedValue({ data: [], error: null });
    await expect(loadBuyerRatings(scope)).rejects.toThrow();
  });
  it.each([
    { data: null, error: {} },
    { data: {}, error: null },
    { data: [{ ...receipt, status: 'unknown' }], error: null },
  ])('rejects unavailable or malformed history', async (result) => {
    rpc.mockResolvedValue(result);
    await expect(loadBuyerRatings(scope)).rejects.toThrow();
  });
});
