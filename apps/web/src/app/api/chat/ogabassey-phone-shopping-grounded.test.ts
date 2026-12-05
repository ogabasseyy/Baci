import { expect, it, vi } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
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
