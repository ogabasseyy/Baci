import { beforeEach, expect, it, vi } from 'vitest';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { merchantListingDecision } from './merchant-listing-decision';
import type { Advice } from './shopping-advice';

const mock = vi.hoisted(() => ({
  detail: vi.fn(),
  search: vi.fn(),
  variants: vi.fn(),
}));
vi.mock('@/ai/chat-tool-handlers', () => ({
  handleGetProductDetails: mock.detail,
  handleSearchProducts: mock.search,
}));
vi.mock('@/app/api/chat/read-chat-catalog-variants', () => ({
  readChatCatalogVariants: mock.variants,
}));
vi.mock('@/lib/supabase/public', () => ({ createPublicClient: () => ({}) }));
const tenant = {
  merchantId: crypto.randomUUID(),
  merchantSlug: 'computing',
  currencyCode: 'NGN',
  priceNegotiationEnabled: false,
  agenticCheckoutEnabled: false,
  businessName: 'Computing',
};
const products = [
  'iPad Air',
  'iPad Pro',
  'Dell Latitude 7400',
  'Acer Swift 5',
  'Yoga 7',
].map((name, index) => ({
  id: crypto.randomUUID(),
  slug: `device-${index}`,
  name,
  category: index < 2 ? 'Tablets' : 'Laptops',
  brand: index < 2 ? 'Apple' : name.split(' ')[0],
  price: 310000,
  stock: 5,
  status: 'active',
  has_variants: index < 2,
  manage_stock: true,
  image_url: null,
  description: null,
}));
const variants = products.slice(0, 2).flatMap(({ id }, i) =>
  ['256GB', '512GB'].map((storage, j) => ({
    id: crypto.randomUUID(),
    product_id: id,
    attributes: { storage },
    stock_quantity: 3,
    price_override: 300000 + 100000 * i + 20000 * j,
  }))
);
beforeEach(() => {
  vi.resetAllMocks();
  mock.detail.mockImplementation(({ productId }) =>
    products.find((p) => p.id === productId)
  );
  mock.search.mockResolvedValue({ products, total: products.length });
  mock.variants.mockResolvedValue(variants);
});
function ask(
  text: string,
  action: Advice['action'],
  prior?: ShoppingState,
  subject: Advice['subject'] = null
) {
  return merchantListingDecision({
    tenant,
    signal: new AbortController().signal,
    advice: { action, subject, priority: 'value' },
    text,
    prior,
  });
}
const ids = (i: number, j: number) => [
  { productId: products[i].id },
  { productId: products[j].id },
];
it('verifies a new named pair even when only the prior comparison identified the category', async () => {
  const saved: ShoppingState = {
    version: 1,
    targets: [],
    budget: null,
    catalogue: { family: 'laptops', slots: ids(3, 4) },
  };
  const next = await ask(
    'Compare Dell Latitude 7400 and Acer Swift 5',
    'compare',
    saved,
    'first'
  );
  expect(next?.state?.catalogue?.slots).toEqual(ids(2, 3));
  expect(mock.detail).not.toHaveBeenCalled();
});
it('refuses a missing new operand instead of quoting a stale pair', async () => {
  const saved: ShoppingState = {
    version: 1,
    targets: [],
    budget: null,
    catalogue: { family: 'laptops', slots: ids(3, 4) },
  };
  const next = await ask(
    'Compare Dell Latitude 7400 and ZenBook X77',
    'compare',
    saved
  );
  expect(next?.reply.events).toEqual([]);
  expect(mock.detail).not.toHaveBeenCalled();
});
it('binds each card and receipt to its own quoted configuration', async () => {
  const both = await ask(
    'Compare iPad Air 256GB and iPad Pro 512GB',
    'compare'
  );
  expect(both?.reply.events[0]?.products.map((p) => p.price)).toEqual([
    300000, 420000,
  ]);
  expect(both?.state?.catalogue?.slots.map((s) => s?.variantId)).toEqual([
    variants[0].id,
    variants[3].id,
  ]);
});
it('does not offer a different capacity if one requested configuration has sold out', async () => {
  mock.variants.mockResolvedValue(variants.slice(0, 3));
  const next = await ask(
    'Compare iPad Air 256GB and iPad Pro 512GB',
    'compare'
  );
  expect(next?.reply.events).toEqual([]);
});
it('saves a changed SKU in place and verifies it on the next lookup', async () => {
  const saved: ShoppingState = {
    version: 1,
    targets: [],
    budget: null,
    catalogue: {
      family: 'tablets',
      recommended: 1,
      slots: [
        { productId: products[0].id, variantId: variants[0].id },
        { productId: products[1].id, variantId: variants[2].id },
      ],
    },
  };
  const revised = await ask(
    'How much is the second one in 512GB?',
    'price',
    saved,
    'second'
  );
  expect(revised?.reply.events[0]?.products[0]?.price).toBe(420000);
  expect(revised?.state?.catalogue?.slots.map((s) => s?.variantId)).toEqual([
    variants[0].id,
    variants[3].id,
  ]);
  const lookup = await ask(
    'Do you still have your pick?',
    'stock',
    revised?.state,
    'recommendation'
  );
  expect(lookup?.reply.events[0]?.products[0]?.price).toBe(420000);
});

it('clears the winner on a tied recheck and does not carry it into the next question', async () => {
  const saved: ShoppingState = {
    version: 1,
    targets: [],
    budget: null,
    catalogue: { family: 'laptops', slots: ids(3, 4), recommended: 1 },
  };
  const comparison = await ask(
    'Compare the two you just showed me',
    'compare',
    saved
  );
  expect(comparison?.reply.text).toContain('same minimum');
  expect(comparison?.state?.catalogue?.recommended).toBeUndefined();
  const next = await ask(
    'How much is your pick?',
    'price',
    comparison?.state,
    'recommendation'
  );
  expect(next?.reply.events[0]?.products).toHaveLength(2);
});
