import { expect, it, vi } from 'vitest';
import {
  merchantId,
  product,
  productId,
  variantId,
} from '@/lib/chatwoot/product-card-projection.test-support';
import { readDirectOptions } from './read-direct-options';

const snapshot = vi.hoisted(() => vi.fn());
vi.mock('@/lib/storefront-pdp-core-snapshot', () => ({
  readStorefrontPdpCoreSnapshot: snapshot,
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
function load() {
  return readDirectOptions(productId, 'phone-15', merchantId, 'NGN');
}
function setup(
  variant: Record<string, unknown>,
  overrides: Record<string, unknown> = {}
) {
  const row = {
    id: variantId,
    product_id: productId,
    attributes: { color: 'Yellow' },
    ...variant,
  };
  snapshot.mockResolvedValue({
    status: 'found',
    value: {
      kind: 'product',
      product: product({
        has_variants: true,
        product_variants: [row],
        ...overrides,
      }),
    },
  });
}
it('distinguishes an unavailable snapshot from removed inventory', async () => {
  snapshot.mockResolvedValue({ status: 'unavailable' });
  await expect(load()).rejects.toThrow();
  snapshot.mockResolvedValue({ status: 'not_found' });
  await expect(load()).resolves.toEqual([]);
});
it.each([
  [
    {
      effective_policy: 'serialized_strict',
      available_units: 2,
      stock_quantity: 9,
    },
    true,
    2,
  ],
  [
    {
      effective_policy: 'serialized_strict',
      available_units: 0,
      stock_quantity: 9,
    },
    true,
    0,
  ],
  [{ stock_quantity: 3 }, true, 3],
  [{ in_stock: true }, true, 1],
  [
    { effective_policy: 'serialized_then_unlimited', stock_quantity: 0 },
    false,
    1,
  ],
] as const)('uses inventory policy for %j', async (variant, managed, stock) => {
  setup(variant);
  expect(await load()).toMatchObject([{ id: variantId, managed, stock }]);
});
it('never accepts a product from another tenant', async () => {
  setup({ stock_quantity: 2 }, { merchant_id: 'another-store' });
  await expect(load()).rejects.toThrow();
});
