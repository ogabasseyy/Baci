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
  overrides: Record<string, unknown> = {},
  mediaIncomplete = false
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
      mediaIncomplete,
      product: product({
        has_variants: true,
        variant_model: 'sku_matrix',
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
  [{ in_stock: true }, true, null],
  [
    { effective_policy: 'serialized_then_unlimited', stock_quantity: 0 },
    false,
    null,
  ],
] as const)('uses inventory policy for %j', async (variant, managed, stock) => {
  setup(variant);
  expect(await load()).toMatchObject([{ id: variantId, managed, stock }]);
});
it('never accepts a product from another tenant', async () => {
  setup({ stock_quantity: 2 }, { merchant_id: 'another-store' });
  await expect(load()).rejects.toThrow();
});

it('never treats parent inventory as proof for a managed SKU with missing stock', async () => {
  setup({ stock_quantity: null });
  expect(await load()).toMatchObject([
    { id: variantId, stock: null, availability: 'out_of_stock', unverified: true },
  ]);
});
it('keeps unmanaged inventory sellable and respects explicit zero stock', async () => {
  setup({ stock_quantity: null }, { manage_stock: false });
  expect(await load()).toMatchObject([
    { managed: false, availability: 'in_stock' },
  ]);
  setup({ stock_quantity: 0 });
  expect(await load()).toMatchObject([
    { managed: true, availability: 'out_of_stock', stock: 0 },
  ]);
});
it('rejects duplicate variant IDs, mismatched products and multi-unit minimums', async () => {
  const row = {
    id: variantId,
    product_id: productId,
    attributes: { color: 'Yellow' },
    stock_quantity: 2,
  };
  for (const patch of [
    { product_variants: [row, row] },
    { id: variantId },
    { minimum_order_quantity: 2 },
  ]) {
    setup(row, patch);
    await expect(load()).rejects.toThrow();
  }
});

it('uses the current product photo for storage-only variants without substituting it for a selected colour', async () => {
  setup({ stock_quantity: 1, attributes: { storage: '256GB' } });
  expect((await load())[0].image).toBe('https://cdn.example.test/phone.jpg');
  setup({ stock_quantity: 1, attributes: { color: 'Yellow' } });
  expect((await load())[0].image).toBeUndefined();
});

it('rejects a snapshot that changed to legacy variants', async () => {
  setup({ stock_quantity: 2, price: 210000 }, { variant_model: 'legacy' });
  await expect(load()).rejects.toThrow();
});

it('distinguishes unresolved colour media from a confirmed missing image', async () => {
  setup({ stock_quantity: 2, price_override: 210000 }, {}, true);
  expect((await load())[0]).toMatchObject({ mediaIncomplete: true });
  setup({ stock_quantity: 2, price_override: 210000 });
  expect((await load())[0].mediaIncomplete).toBeFalsy();
});
it('normalizes raw merchant axes before the cart, including across snapshot rechecks', async () => {
  setup({
    stock_quantity: 2,
    price_override: 210000,
    attributes: { Colour: 'Yellow', storage_capacity: '128GB' },
  });
  const [a] = await load();
  setup({
    stock_quantity: 2,
    price_override: 210000,
    attributes: { COLOR: 'Yellow', Storage: '128GB' },
  });
  const [b] = await load();
  expect(a.attributes).toEqual({ color: 'Yellow', storage: '128GB' });
  expect(a.attributes).toEqual(b.attributes);
});
