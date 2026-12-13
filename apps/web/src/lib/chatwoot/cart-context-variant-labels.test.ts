import { describe, expect, it, vi } from 'vitest';
import { cartContextFixture } from './cart-context.test-support';

const {
  loadChatwootCartContext,
  merchantId,
  mocks,
  prepareVerifiedCart,
  request,
} = cartContextFixture;

describe('Chatwoot variant labels during cart authorization', () => {
  it('loads only the merchant’s referenced variants and keeps labels tied to the product', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    prepareVerifiedCart('v1');
    mocks.productQuery.in
      .mockResolvedValueOnce({
        data: [{ id: 'product-1', name: 'Phone' }],
        error: null,
      })
      .mockResolvedValueOnce({
        data: [
          { id: 'v1', product_id: 'other', attributes: { storage: '64GB' } },
          {
            id: 'v1',
            product_id: 'product-1',
            attributes: {
              storage_capacity: '256 GB',
              colour: 'Yellow',
              sku: 'private',
              notes: 'private',
            },
          },
        ],
        error: null,
      });
    const result = await loadChatwootCartContext(request(), {
      includeProductNames: true,
    });
    expect(mocks.productQuery.eq.mock.calls).toEqual([
      ['merchant_id', merchantId],
    ]);
    expect(mocks.variants).toHaveBeenCalledWith(
      'get_storefront_product_variants',
      { p_product_ids: ['product-1'] }
    );
    expect(mocks.productQuery.in).toHaveBeenCalledWith('id', ['v1']);
    expect(result).toMatchObject({
      ok: true,
      lineLabels: { 'server-line': '256GB / Yellow' },
    });
  });

  it('skips variants if the merchant did not resolve the product', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    prepareVerifiedCart('v1');
    mocks.productQuery.in.mockResolvedValueOnce({ data: [], error: null });
    expect(
      await loadChatwootCartContext(request(), { includeProductNames: true })
    ).toMatchObject({ ok: false });
    expect(mocks.variants).not.toHaveBeenCalled();
  });
  it('preserves the product name on an unavailable variant lookup', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    prepareVerifiedCart('v1');
    mocks.productQuery.in
      .mockResolvedValueOnce({
        data: [{ id: 'product-1', name: 'Phone' }],
        error: null,
      })
      .mockRejectedValueOnce(new Error('Unavailable'));
    expect(
      await loadChatwootCartContext(request(), { includeProductNames: true })
    ).toMatchObject({
      ok: true,
      productNames: { 'product-1': 'Phone' },
      lineLabels: {},
    });
  });
  it('still authorizes the verified base name when the variant lookup hangs', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    prepareVerifiedCart('v1');
    mocks.productQuery.in
      .mockResolvedValueOnce({
        data: [{ id: 'product-1', name: 'Phone' }],
        error: null,
      })
      .mockReturnValueOnce(new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const completed = vi.fn();
      void loadChatwootCartContext(request(), {
        includeProductNames: true,
      }).then(completed);
      await vi.advanceTimersByTimeAsync(1000);
      expect(completed).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: true,
          productNames: { 'product-1': 'Phone' },
          lineLabels: {},
        })
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
