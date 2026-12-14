import { expect, it, vi } from 'vitest';
import {
  merchantId,
  product,
  productId,
  variantId,
} from '@/lib/chatwoot/product-card-projection.test-support';
import { acceptsShoppingNarration } from './accepts-shopping-narration';
import { ogabasseyVpsCard } from './ogabassey-vps-card';

const read = vi.hoisted(() => vi.fn());
const db = vi.hoisted(() => ({
  abortSignal: vi.fn().mockReturnThis(),
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
}));
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => db }));
vi.mock('@/lib/storefront-pdp-core-snapshot', () => ({
  readStorefrontPdpCoreSnapshot: read,
}));
const ref = { id: productId, slug: 'phone-15', variantId, price: 320000 };
const row = product({
  has_variants: true,
  variant_model: 'sku_matrix',
  product_variants: [
    {
      id: variantId,
      product_id: productId,
      attributes: { color: 'Yellow', storage: '256GB' },
      price_override: 320000,
      stock_quantity: 2,
    },
  ],
});
function setup(overrides: Record<string, unknown> = {}) {
  read.mockResolvedValue({
    status: 'found',
    value: { kind: 'product', product: { ...row, ...overrides } },
  });
}
it('uses the resolved store and current variant for a card', async () => {
  setup();
  expect(await ogabasseyVpsCard(merchantId, ref)).toMatchObject({
    id: productId,
    selection: { variant_id: variantId },
    price: 320000,
    name: 'Phone 15',
  });
  expect(read).toHaveBeenCalledWith(db, {
    merchantId,
    productSlug: 'phone-15',
  });
});
it('leaves options open when no exact choice has been made', async () => {
  setup();
  expect(
    await ogabasseyVpsCard(merchantId, { ...ref, variantId: null, price: null })
  ).not.toHaveProperty('selection');
});
it.each([
  { merchant_id: 'different' },
  { id: 'another' },
  { status: 'draft' },
  { minimum_order_quantity: 2 },
  { product_variants: [] },
])('rejects mismatched or removed products %j', async (overrides) => {
  setup(overrides);
  expect(await ogabasseyVpsCard(merchantId, ref)).toBeNull();
});
it('does not silently substitute a stale option or changed price', async () => {
  setup();
  expect(
    await ogabasseyVpsCard(merchantId, { ...ref, variantId: productId })
  ).toBeNull();
  expect(await ogabasseyVpsCard(merchantId, { ...ref, price: 1 })).toBeNull();
});
it('anchors narration to the displayed minimum unless a specific option was chosen', async () => {
  setup({
    product_variants: [
      ...(row.product_variants as Record<string, unknown>[]),
      {
        ...(row.product_variants as Record<string, unknown>[])[0],
        id: productId,
        attributes: { color: 'Blue', storage: '256GB' },
        price_override: 360000,
      },
    ],
  });
  const selected = await ogabasseyVpsCard(merchantId, {
    ...ref,
    variantId: null,
    price: null,
  });
  if (!selected) throw new Error('missing card');
  expect(selected.price).toBe(320000);
  expect(selected.verifiedOffer).toMatch(/Phone 15 starts at ₦320,000/);
  expect(
    acceptsShoppingNarration(
      'It costs ₦360,000.',
      [selected],
      new Set([selected.price])
    )
  ).toBe(false);
});
it('does not return a general card with no buyable SKU', async () => {
  setup({
    product_variants: (row.product_variants as Record<string, unknown>[]).map(
      (v) => ({
        ...v,
        is_purchasable: false,
        in_stock: false,
        stock_quantity: 0,
        stock: 0,
      })
    ),
    stock: 0,
    stock_quantity: 0,
  });
  expect(
    await ogabasseyVpsCard(merchantId, { ...ref, variantId: null, price: null })
  ).toBeNull();
});
it('builds the only allowed stock description from the current option', async () => {
  setup();
  const card = await ogabasseyVpsCard(merchantId, ref);
  expect(card?.verifiedOffer).toMatch(/Yellow.*256GB.*₦320,000/);
});

it('resolves slugless history by active product ID for this merchant only and rechecks the SKU', async () => {
  setup();
  const hint = { ...ref, slug: null, price: null };
  db.maybeSingle
    .mockResolvedValueOnce({ data: { slug: 'phone-15' } })
    .mockResolvedValueOnce({ data: null });
  expect(
    (await ogabasseyVpsCard(merchantId, hint, 'history'))?.selection?.variant_id
  ).toEqual(variantId);
  expect(db.eq).toHaveBeenCalledWith('merchant_id', merchantId);
  expect(db.eq).toHaveBeenCalledWith('id', productId);
  expect(db.eq).toHaveBeenCalledWith('status', 'active');
  expect(await ogabasseyVpsCard(merchantId, hint, 'history')).toBeNull();
  expect(await ogabasseyVpsCard(merchantId, hint)).toBeNull();
});

it('propagates cancellation to slug resolution and catalogue verification', async () => {
  setup();
  const { signal } = new AbortController();
  db.maybeSingle.mockResolvedValueOnce({ data: { slug: 'phone-15' } });
  await ogabasseyVpsCard(
    merchantId,
    { ...ref, price: null, slug: null },
    'history',
    signal
  );
  expect(db.abortSignal).toHaveBeenCalledWith(signal);
  expect(read).toHaveBeenLastCalledWith(
    db,
    expect.objectContaining({ signal })
  );
  expect(
    await ogabasseyVpsCard(merchantId, { ...ref, price: null })
  ).toBeNull();
});
