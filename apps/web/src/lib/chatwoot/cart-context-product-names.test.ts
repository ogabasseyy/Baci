import { describe, expect, it, vi } from 'vitest';
import { cartContextFixture } from './cart-context.test-support';

const {
  loadChatwootCartContext,
  merchantId,
  mocks,
  prepareVerifiedCart,
  request,
} = cartContextFixture;

describe('Chatwoot cart product-name projection', () => {
  it('queries names under the independently resolved merchant for referenced products', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    prepareVerifiedCart();
    const result = await loadChatwootCartContext(request(), {
      includeProductNames: true,
    });

    expect(result).toMatchObject({
      ok: true,
      productNames: { 'product-1': 'Server catalog name' },
    });
    expect(mocks.productQuery.select).toHaveBeenCalledWith('id, name');
    expect(mocks.productQuery.eq).toHaveBeenCalledWith(
      'merchant_id',
      merchantId
    );
    expect(mocks.productQuery.eq).not.toHaveBeenCalledWith('status', 'active');
    expect(mocks.productQuery.in).toHaveBeenCalledWith('id', ['product-1']);
  });

  it('does not query products by default', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    prepareVerifiedCart();

    await expect(loadChatwootCartContext(request())).resolves.toMatchObject({
      ok: true,
    });

    expect(mocks.productQuery.select).not.toHaveBeenCalled();
    expect(mocks.productQuery.in).not.toHaveBeenCalled();
  });

  it('keeps the canonical name of an inactive cart product available', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    prepareVerifiedCart();
    mocks.productQuery.in.mockResolvedValue({
      data: [
        {
          id: 'product-1',
          name: 'Previously available product',
          status: 'inactive',
        },
      ],
      error: null,
    });

    await expect(
      loadChatwootCartContext(request(), { includeProductNames: true })
    ).resolves.toMatchObject({
      ok: true,
      productNames: { 'product-1': 'Previously available product' },
    });
  });

  it.each([
    ['query error', { data: null, error: new Error('query failed') }],
    ['null data', { data: null, error: null }],
  ])('fails closed on a product-name lookup %s', async (_label, result) => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    prepareVerifiedCart();
    mocks.productQuery.in.mockResolvedValue(result);

    await expect(
      loadChatwootCartContext(request(), { includeProductNames: true })
    ).resolves.toMatchObject({
      ok: false,
      status: 503,
      code: 'temporarily_unavailable',
    });
  });

  it('trims and truncates server product names to 120 characters', async () => {
    vi.stubEnv('EKAETTE_CHATWOOT_CONTEXT_ENABLED', 'true');
    prepareVerifiedCart();
    mocks.productQuery.in.mockResolvedValue({
      data: [{ id: 'product-1', name: `  ${'P'.repeat(140)}  ` }],
      error: null,
    });

    await expect(
      loadChatwootCartContext(request(), { includeProductNames: true })
    ).resolves.toMatchObject({
      ok: true,
      productNames: { 'product-1': 'P'.repeat(120) },
    });
  });
});
