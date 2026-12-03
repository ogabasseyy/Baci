import { beforeEach, describe, expect, it, vi } from 'vitest';

const { client, query } = vi.hoisted(() => {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    order: vi.fn(),
    range: vi.fn(),
    maybeSingle: vi.fn(),
  };
  return { query, client: { from: vi.fn(() => query) } };
});
vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock('@/lib/cached-data', () => ({ getPublicSupabaseClient: () => client }));

import {
  getStoreRepairProduct,
  loadStoreRepairProducts,
} from './store-repair-products';

const phone = {
  id: 'p1',
  name: 'iPhone 16',
  brand: 'Apple',
  category: 'Phones',
  images: ['https://example.com/phone.jpg'],
  product_categories: [],
};
beforeEach(() => {
  vi.clearAllMocks();
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.order.mockReturnValue(query);
});
describe('store repair products', () => {
  it('pages beyond accessories and scopes every page to the public active merchant catalogue', async () => {
    query.range
      .mockResolvedValueOnce({
        data: Array.from({ length: 200 }, (_, index) => ({
          ...phone,
          id: `case${index}`,
          name: 'iPhone case',
        })),
        error: null,
      })
      .mockResolvedValueOnce({ data: [phone], error: null });
    expect(await loadStoreRepairProducts('merchant')).toEqual([
      {
        kind: 'store-product',
        productId: 'p1',
        displayName: 'Apple iPhone 16',
        deviceType: 'Smartphone',
        imageUrl: 'https://example.com/phone.jpg',
        brand: 'Apple',
      },
    ]);
    expect(query.range.mock.calls).toEqual([
      [0, 199],
      [200, 399],
    ]);
    expect(query.eq).toHaveBeenCalledWith('merchant_id', 'merchant');
    expect(query.eq).toHaveBeenCalledWith('status', 'active');
  });
  it('does not classify accessories as valid product preselection', async () => {
    query.maybeSingle.mockResolvedValue({
      data: { ...phone, name: 'iPhone charger' },
      error: null,
    });
    expect(await getStoreRepairProduct('merchant', 'p1')).toBeNull();
    expect(query.eq).toHaveBeenCalledWith('id', 'p1');
  });
  it('fails explicitly if the catalogue exceeds the bounded scan', async () => {
    query.range.mockResolvedValue({
      data: Array.from({ length: 200 }, () => phone),
      error: null,
    });
    await expect(loadStoreRepairProducts('merchant')).rejects.toThrow(
      'pagination limit'
    );
    expect(query.range).toHaveBeenCalledTimes(25);
  });

  it('propagates failed catalogue reads without caching a partial device set', async () => {
    query.range.mockResolvedValue({ data: null, error: new Error('failed') });
    await expect(loadStoreRepairProducts('merchant')).rejects.toThrow('failed');
  });
});
