import { expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { attachShoppingProductIds } from '@/lib/ekaette-shopping/attach-shopping-product-ids';
import { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

const phones = [
  {
    id: 'galaxy',
    name: 'Samsung Galaxy S22 Ultra',
    slug: 'samsung-galaxy-s22-ultra',
  },
  { id: 'iphone', name: 'iPhone 16', slug: 'iphone-16' },
].map(
  (phone): ChatProductResult => ({
    ...phone,
    brand: null,
    category: 'Phones',
    description: null,
    image_url: null,
    has_variants: true,
    manage_stock: true,
    price: 500000,
    status: 'active',
    stock: 1,
  })
);
const targets = phones.map(({ name }) => ({
  model: name,
  storage: [],
  colors: [],
  conditions: [],
}));
const ask = (content: string) => [{ role: 'user' as const, content }];

it('keeps one verified listing ID per choice when both choices share a card', async () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const product = { ...phones[1], id };
  const reply = await answerPhoneShopping({
    messages: ask('Compare iPhone 16 128GB and iPhone 16 256GB'),
    currency: 'NGN',
    search: async () => [product],
    inspect: async () => ({
      slug: product.slug ?? '',
      name: product.name,
      currency: 'NGN',
      price: 500000,
      availability: 'in_stock',
      variants: [128, 256].map((size) => ({
        id: String(size),
        attributes: { storage: `${size} GB` },
        price: size === 128 ? 500000 : 600000,
        availability: 'in_stock' as const,
      })),
    }),
  });
  expect(
    reply?.events.flatMap(({ products }) => products.map(({ id }) => id))
  ).toEqual([id]);
  expect(reply).toHaveProperty('targetProductIds', [id, id]);
});

it.each([
  'Compare an unlocked Galaxy S22 Ultra with iPhone 16',
  'Compare them, make Galaxy S22 Ultra unlocked and leave the second one as is',
  'Compare them, make Galaxy S22 Ultra unlocked',
])('withholds only the operand with a catalog-unverified requirement for %s', async (latest) => {
  const inspect = vi.fn(async (slug: string) => ({
    slug,
    name: phones[1].name,
    currency: 'NGN',
    price: 500000,
    availability: 'in_stock' as const,
    variants: [
      {
        id: 'iphone-used',
        attributes: { storage: '128 GB' },
        price: 500000,
        availability: 'in_stock' as const,
      },
    ],
  }));
  const reply = await answerPhoneShopping({
    plannedIntent:
      compileShoppingIntent(
        {
          intent: 'compare',
          targets,
          budget: null,
          priority: 'price',
        },
        'NGN',
        undefined,
        latest
      ) ?? undefined,
    messages: ask(latest),
    currency: 'NGN',
    search: async () => phones,
    inspect,
  });

  expect(inspect.mock.calls).toEqual([['iphone-16']]);
  expect(
    reply?.events.flatMap(({ products }) => products.map(({ slug }) => slug))
  ).toEqual(['iphone-16']);
});

it.each([
  'out_of_stock',
  'over_budget',
] as const)('keeps a verified listing through a %s response and retries that same listing', async (reason) => {
  const selected = { ...phones[1], id: '22222222-2222-4222-8222-222222222222' };
  const alternative = {
    ...selected,
    id: '33333333-3333-4333-8333-333333333333',
    slug: 'backup-iphone-16',
  };
  const plan = {
    intent: 'lookup' as const,
    targets: [{ ...targets[1], reference: 0 }],
    budget: { amount: 600000, currency: 'NGN', exclusive: false },
    priority: 'price' as const,
  };
  const prior = {
    version: 1 as const,
    targets: [{ ...targets[1], model: 'iphone 16' }],
    budget: plan.budget,
    productIds: [selected.id],
  };
  const search = vi.fn(async () => [alternative]);
  const findProduct = vi.fn(async (id: string) =>
    id === selected.id ? selected : null
  );
  const inspect = vi.fn(async (slug: string) => ({
    slug,
    name: selected.name,
    currency: 'NGN',
    price: reason === 'over_budget' ? 650000 : 500000,
    availability:
      reason === 'out_of_stock'
        ? ('out_of_stock' as const)
        : ('in_stock' as const),
    variants: [],
  }));
  const question = 'How much is it?';
  const intent = compileShoppingIntent(plan, 'NGN', prior, question);
  if (!intent) throw new Error('Pinned recheck fixture must compile');
  const reply = await answerPhoneShopping({
    plannedIntent: intent,
    messages: ask(question),
    currency: 'NGN',
    search,
    findProduct,
    inspect,
  });
  if (!reply) throw new Error('Pinned recheck must answer');
  expect(reply.events).toEqual([]);
  expect(reply.text).toMatch(
    reason === 'out_of_stock' ? /out of stock/i : /budget/i
  );
  const next = attachShoppingProductIds(intent, reply);
  expect(next?.productIds).toEqual([selected.id]);
  const retry = compileShoppingIntent(plan, 'NGN', next, 'Try again');
  expect(retry?.productIdFor(0)).toBe(selected.id);
  await answerPhoneShopping({
    plannedIntent: retry ?? undefined,
    messages: ask('Try again'),
    currency: 'NGN',
    search,
    findProduct,
    inspect,
  });
  expect(findProduct.mock.calls).toEqual([[selected.id], [selected.id]]);
  expect(search).not.toHaveBeenCalled();
});

it('applies a bare coverage question to the referenced phone’s budget', async () => {
  const phone = { ...phones[1], price: 550000 };
  const reply = await answerPhoneShopping({
    messages: [...ask('Show me an iPhone 16'), ...ask('Will ₦500k cover?')],
    currency: 'NGN',
    search: async () => [phone],
    inspect: async (slug) => ({
      name: phone.name,
      slug,
      currency: 'NGN',
      price: phone.price,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.text).toContain(
    'no matching option meets your ₦500,000 budget'
  );
  expect(reply?.events).toEqual([]);
});
