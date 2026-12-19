import { beforeEach, expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { createChatPresentationEventCollector } from '@/app/api/chat/create-chat-presentation-event-collector';
import { shoppingStateSchema } from '@/schemas/ekaette-shopping-state';
import { discoveryChoices } from './discovery-choices';
import { merchantListingDecision } from './merchant-listing-decision';
import type { Advice } from './shopping-advice';

const mock = vi.hoisted(() => ({ search: vi.fn(), detail: vi.fn() }));
vi.mock('@/ai/chat-tool-handlers', () => ({
  handleSearchProducts: mock.search,
  handleGetProductDetails: mock.detail,
}));
const tenant = {
  merchantId: 'eeeeeeee-3333-4333-8333-333333333333',
  merchantSlug: 'second-store',
  currencyCode: 'NGN',
  priceNegotiationEnabled: false,
  agenticCheckoutEnabled: false,
  businessName: 'Second Store',
};
const signal = new AbortController().signal;
const laptop: ChatProductResult = {
  id: 'eeeeeeee-3333-4333-8333-333333333334',
  slug: 'swift',
  brand: 'Acer',
  category: 'Gaming Laptops',
  name: 'Acer Swift 5',
  price: 450000,
  description: null,
  stock: 3,
  manage_stock: true,
  has_variants: false,
  image_url: null,
  status: 'active',
};
const other = {
  ...laptop,
  id: 'eeeeeeee-3333-4333-8333-333333333335',
  slug: 'air',
  name: 'MacBook Air M2',
  brand: 'Apple',
  price: 620000,
};
function display(products: ChatProductResult[]) {
  const out = createChatPresentationEventCollector();
  out.capture('searchProducts', { products });
  return discoveryChoices({
    events: out.getEvents(),
    text: 'Here are the listings',
  });
}
function call(
  text: string,
  action: Advice['action'],
  prior?: ReturnType<typeof display>,
  subject: Advice['subject'] = null,
  categoryGoal?: true
) {
  return merchantListingDecision({
    tenant,
    text,
    advice: { action, subject, priority: 'value', categoryGoal },
    prior,
    signal,
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.search.mockResolvedValue({ products: [other, laptop], total: 2 });
  mock.detail.mockImplementation(async ({ productId }) =>
    [other, laptop].find((row) => row.id === productId)
  );
});
it('records visible computer cards by ID with no merchant-supplied prose or cached prices', () => {
  const state = display([laptop, other]);
  expect(state?.catalogue?.slots).toEqual([
    { productId: laptop.id },
    { productId: other.id },
  ]);
  expect(shoppingStateSchema.parse(state)).toEqual(state);
  expect(JSON.stringify(state)).not.toMatch(/Acer|620000/);
});
it('resolves the requested pair in operand order regardless of search rank and rechecks the recommendation', async () => {
  const first = await call(
    'Compare Acer Swift 5 and MacBook Air M2',
    'compare'
  );
  expect(first?.reply.events[0]?.products.map((p) => p.id)).toEqual([
    laptop.id,
    other.id,
  ]);
  expect(first?.reply.text).toContain('170,000');
  expect(first?.reply.text).toContain('Acer Swift 5');
  const saved = shoppingStateSchema.parse(first?.state);
  mock.detail.mockResolvedValueOnce({ ...laptop, price: 399000 });
  const next = await call(
    'How much is your pick?',
    'price',
    saved,
    'recommendation'
  );
  expect(next?.reply.events[0]?.products[0]).toMatchObject({
    price: 399000,
    id: laptop.id,
  });
  expect(mock.detail).toHaveBeenCalledWith(
    { productId: laptop.id },
    tenant,
    signal,
    'throw'
  );
});
it('keeps the original slots on a follow-up and does not substitute another offer for a sold-out listing', async () => {
  const saved = display([other, laptop]);
  mock.detail.mockResolvedValueOnce({ ...laptop, stock: 0 });
  const next = await call(
    'Is the second one still available?',
    'stock',
    saved,
    'second'
  );
  expect(next?.reply.events).toEqual([]);
  expect(next?.state?.catalogue?.slots).toEqual(saved?.catalogue?.slots);
  expect(mock.search).not.toHaveBeenCalled();
  expect(mock.detail).toHaveBeenCalledWith(
    { productId: laptop.id },
    tenant,
    signal,
    'throw'
  );
});
it('compares visible tablet cards after checking them again in this store', async () => {
  const tablets = [
    { ...other, category: 'Tablets', name: 'iPad Air' },
    { ...laptop, category: 'Tablets', name: 'Zen Slate' },
  ];
  mock.detail.mockImplementation(async ({ productId }) =>
    tablets.find((row) => row.id === productId)
  );
  const result = await call(
    'Help me choose between those two',
    'compare',
    display(tablets)
  );
  expect(result?.reply.events[0]?.products.map((p) => p.name)).toEqual([
    'iPad Air',
    'Zen Slate',
  ]);
  expect(result?.reply.text).toContain('Zen Slate');
  expect(mock.search).not.toHaveBeenCalled();
});
it('does not replace one omitted model with an unrelated ranked result', async () => {
  const result = await call(
    'Compare MacBook Air M2 and Dell Latitude 7400',
    'compare'
  );
  expect(result?.reply.events).toEqual([]);
  expect(result?.reply.text).not.toContain('Acer');
});
it('checks the minimum order cost and excludes incompatible categories', async () => {
  const expensive = { ...laptop, minimum_order_quantity: 2 };
  const sleeve = {
    ...other,
    name: 'MacBook sleeve',
    category: 'Accessories',
    price: 1200,
  };
  mock.search.mockResolvedValue({
    products: [sleeve, expensive, other],
    total: 3,
  });
  const result = await call(
    'Recommend a laptop under ₦700,000',
    'recommend',
    undefined,
    null,
    true
  );
  expect(result?.reply.events[0]?.products.map((p) => p.id)).toEqual([
    other.id,
  ]);
  expect(result?.state?.budget?.amount).toBe(700000);
});
it('does not use a laptop to answer a changed phone question', async () => {
  expect(
    await call(
      'Compare iPhone 13 and iPhone 14',
      'compare',
      display([other, laptop])
    )
  ).toBeUndefined();
  expect(mock.detail).not.toHaveBeenCalled();
});
it('does not use one valid slot to replace a missing second product', async () => {
  mock.detail.mockResolvedValueOnce(null);
  const result = await call(
    'Which should I buy?',
    'recommend',
    display([laptop, other])
  );
  expect(result?.reply.events).toEqual([]);
  expect(mock.search).not.toHaveBeenCalled();
});

it('uses both merchant search operands rather than relying on the first page for the category', async () => {
  mock.search.mockImplementation(async ({ query }) => ({
    products: [laptop, other].filter((row) => row.name === query),
    total: 1,
  }));
  const result = await call(
    'Compare Acer Swift 5 and MacBook Air M2',
    'compare'
  );
  expect(result?.reply.events[0].products.map((p) => p.id)).toEqual([
    laptop.id,
    other.id,
  ]);
});
it.each([
  'Compare Acer Swift 5 and MacBook Air M2 Max',
  'Compare Dell Swift 5 and MacBook Air M2',
])('never relaxes a named product identity in %s', async (text) => {
  expect((await call(text, 'compare'))?.reply.events).toEqual([]);
});
it('requires merchant evidence for a new product instead of showing a stale pair', async () => {
  const prior = display([other, laptop]);
  const result = await call('Is the Yoga 7 in stock?', 'stock', prior);
  expect(result?.reply.events ?? []).toEqual([]);
  expect(mock.detail).not.toHaveBeenCalled();
});

it('gives the comparison precedence over an advisory focus when two cards are displayed', async () => {
  const result = await call(
    'Compare the two you just showed me',
    'compare',
    display([other, laptop]),
    'recommendation'
  );
  expect(result?.reply.events[0].products.map((p) => p.id)).toEqual([
    other.id,
    laptop.id,
  ]);
});
it('replaces the old comparison when two current products have verified identities', async () => {
  const result = await call(
    'Compare Acer Swift 5 and MacBook Air M2',
    'compare',
    display([other, laptop]),
    'first'
  );
  expect(result?.reply.events[0].products.map((p) => p.id)).toEqual([
    laptop.id,
    other.id,
  ]);
});
it('keeps multiple reasons for a general category purchase out of product search', async () => {
  const result = await call(
    'I need a laptop for illustration and animation',
    'recommend',
    undefined,
    null,
    true
  );
  expect(result?.reply.events[0].products).toHaveLength(2);
  expect(mock.search).toHaveBeenCalledTimes(1);
  expect(mock.search.mock.calls[0][0].query).toBe('laptops');
});
it('projects a typed category preference with a price ceiling into addressable cards', async () => {
  const result = await call('Show me laptops under ₦500k', 'preference');
  expect(result?.state?.catalogue?.slots).toEqual([{ productId: laptop.id }]);
  expect(result?.reply.events[0].products.map((p) => p.id)).toEqual([
    laptop.id,
  ]);
});

it.each([
  [other, laptop],
  [other],
])('quotes saved prices without inventing a missing recommendation', async (...items) => {
  const result = await call(
    'How much is your pick?',
    'price',
    display(items),
    'recommendation'
  );
  expect(result?.reply.events[0]?.products.map((p) => p.id)).toEqual(
    items.map((p) => p.id)
  );
  for (const item of items)
    expect(result?.reply.text).toContain(item.price.toLocaleString('en'));
  expect(result?.reply.text).not.toContain('I’d pick');
  expect(result?.state?.catalogue?.recommended).toBeUndefined();
});
