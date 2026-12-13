import { expect, it } from 'vitest';
import type { ChatProductResult } from '@/ai/chat-product-result';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

const user = (content: string) => ({ role: 'user' as const, content });
const expensivePhone: ChatProductResult = {
  id: 'iphone',
  slug: 'iphone-16',
  name: 'Apple iPhone 16',
  brand: 'Apple',
  category: 'Phones',
  image_url: null,
  description: null,
  has_variants: false,
  manage_stock: true,
  stock: 5,
  price: 550000,
  status: 'active',
};
const cheaperPhone = {
  ...expensivePhone,
  id: 'galaxy',
  slug: 'galaxy-s22-ultra',
  name: 'Samsung Galaxy S22 Ultra',
  brand: 'Samsung',
  price: 450000,
};

it('asks for the ceiling before looking up a phone within an unknown budget', async () => {
  const reply = await answerPhoneShopping({
    messages: [user('Show me an iPhone 16 within my budget')],
    currency: 'NGN',
    search: async () => [expensivePhone],
    inspect: async () => null,
  });
  expect(reply).toEqual({ events: [], text: 'What is your maximum budget?' });
});

it.each([
  'Which has the better camera?',
  'Which is in stock?',
])('keeps the comparison budget for a follow-up: %s', async (followUp) => {
  const reply = await answerPhoneShopping({
    messages: [
      user('Compare iPhone 16 and Galaxy S22 Ultra under ₦500,000'),
      user(followUp),
    ],
    currency: 'NGN',
    search: async (name) =>
      name === 'iphone 16' ? [expensivePhone] : [cheaperPhone],
    inspect: async (slug) => ({
      name:
        slug === expensivePhone.slug ? expensivePhone.name : cheaperPhone.name,
      slug,
      currency: 'NGN',
      price:
        slug === expensivePhone.slug
          ? expensivePhone.price
          : cheaperPhone.price,
      availability: 'in_stock',
      variants: [],
    }),
  });

  expect(reply?.text).toContain(
    'no matching option meets your ₦500,000 budget'
  );
  expect(reply?.events[0].products.map(({ id }) => id)).toEqual(['galaxy']);
});

it.each([
  [' under ₦500,000', 450000],
  ['', 600000],
] as const)('respects an operand price ceiling with the other phone%s', async (secondLimit, secondPrice) => {
  const reply = await answerPhoneShopping({
    messages: [
      user(
        `Compare iPhone 16 under ₦550,000 with Galaxy S22 Ultra${secondLimit}`
      ),
    ],
    currency: 'NGN',
    search: async (name) =>
      name === 'iphone 16' ? [expensivePhone] : [cheaperPhone],
    inspect: async (slug) => ({
      name:
        slug === expensivePhone.slug ? expensivePhone.name : cheaperPhone.name,
      slug,
      currency: 'NGN',
      price: slug === expensivePhone.slug ? 525000 : secondPrice,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.events[0].products.map(({ id }) => id)).toEqual([
    'iphone',
    'galaxy',
  ]);
});

it('keeps a no-more-than ceiling inclusive and suppresses over-budget cards', async () => {
  for (const price of [500000, 500001]) {
    const reply = await answerPhoneShopping({
      messages: [user('Show me an iPhone 16 no more than ₦500k')],
      currency: 'NGN',
      search: async () => [{ ...expensivePhone, price }],
      inspect: async (slug) => ({
        name: expensivePhone.name,
        slug,
        currency: 'NGN',
        price,
        availability: 'in_stock',
        variants: [],
      }),
    });
    expect(reply).not.toBeNull();
    expect(
      reply?.events.flatMap(({ products }) => products.map(({ id }) => id))
    ).toEqual(price === 500000 ? ['iphone'] : []);
  }
});

it.each([
  'What is the capital of Ghana?',
  'Tell me more about Ghana',
])('expires a phone budget after the unrelated question %s', async (unrelatedQuestion) => {
  const reply = await answerPhoneShopping({
    messages: [
      user('Show iPhone 15 under ₦500,000'),
      user(unrelatedQuestion),
      user('How much is iPhone 16?'),
    ],
    currency: 'NGN',
    search: async () => [expensivePhone],
    inspect: async (slug) => ({
      name: expensivePhone.name,
      slug,
      currency: 'NGN',
      price: expensivePhone.price,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.text).toContain('In stock, ₦550,000');
  expect(reply?.events[0].products).toMatchObject([{ id: 'iphone' }]);
});

it('defers a camera recommendation when both phones meet the budget', async () => {
  const reply = await answerPhoneShopping({
    messages: [
      user(
        'Which has the better camera under ₦600,000, iPhone 16 or Galaxy S22 Ultra?'
      ),
    ],
    currency: 'NGN',
    search: async (name) =>
      name === 'iphone 16' ? [expensivePhone] : [cheaperPhone],
    inspect: async (slug) => ({
      name:
        slug === expensivePhone.slug ? expensivePhone.name : cheaperPhone.name,
      slug,
      currency: 'NGN',
      price:
        slug === expensivePhone.slug
          ? expensivePhone.price
          : cheaperPhone.price,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply).toBeNull();
});

it.each([
  ['iPhone 16 LCD Screen', null],
  ['iPhone 16 battery', 'Screens'],
  ['iPhone 16 housing', 'Parts'],
  ['iPhone 16 replacement battery 4000mAh', null],
  ['Replacement Battery for iPhone 16', null],
  ['iPhone 16 housing black', 'Phones'],
  ['Battery for iPhone 16', 'Phones'],
])('does not offer a replacement item as a phone: %s', async (name, category) => {
  const reply = await answerPhoneShopping({
    messages: [user('How much is the iPhone 16?')],
    currency: 'NGN',
    search: async () => [{ ...expensivePhone, name, category }],
    inspect: async (slug) => ({
      name,
      slug,
      currency: 'NGN',
      price: expensivePhone.price,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.text).toContain('couldn’t confirm a listing');
  expect(reply?.events).toEqual([]);
});

it.each([
  [550000, false],
  [480000, true],
] as const)('keeps the answer honest if the budget lookup fails and the verified price is %s', async (price, fits) => {
  const fullPage = [
    expensivePhone,
    ...Array.from({ length: 9 }, (_, index) => ({
      ...expensivePhone,
      id: `accessory-${index}`,
      name: 'iPhone 16 case',
    })),
  ];
  const reply = await answerPhoneShopping({
    messages: [user('Show me an iPhone 16 under ₦500,000')],
    currency: 'NGN',
    search: async (_query, maxPrice) => {
      if (maxPrice !== undefined) throw new Error('Budget lookup unavailable');
      return fullPage;
    },
    inspect: async (slug) => ({
      name: expensivePhone.name,
      slug,
      currency: 'NGN',
      price,
      availability: 'in_stock',
      variants: [],
    }),
  });

  expect(reply?.catalogChecked).toBe(fits);
  if (fits) {
    expect(reply?.events[0]?.products).toMatchObject([{ price }]);
  } else {
    expect(reply?.events).toEqual([]);
    expect(reply?.text).toContain('couldn’t check the catalog');
    expect(reply?.text).not.toContain('no matching option');
  }
});

it('finds the lower-priced option behind a page of exact-ceiling offers', async () => {
  const ceiling = 500000;
  const atCeiling = { ...expensivePhone, price: ceiling };
  const inBudget = {
    ...expensivePhone,
    id: 'phone-under-budget',
    slug: 'iphone-16-under-budget',
    price: 499999.99,
  };
  const firstPage = [
    atCeiling,
    ...Array.from({ length: 9 }, (_, index) => ({
      ...atCeiling,
      id: `case-${index}`,
      name: 'iPhone 16 case',
    })),
  ];
  const reply = await answerPhoneShopping({
    messages: [user('Show me an iPhone 16 strictly under ₦500,000')],
    currency: 'NGN',
    search: async (_query, maxPrice) =>
      maxPrice !== undefined && maxPrice < ceiling && maxPrice >= inBudget.price
        ? [inBudget]
        : firstPage,
    inspect: async (slug) => ({
      name: atCeiling.name,
      slug,
      currency: 'NGN',
      price: slug === inBudget.slug ? inBudget.price : ceiling,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.events[0]?.products).toMatchObject([{ id: inBudget.id }]);
});

it('routes a shopper asking whether a budget will cover the phone to a price answer', async () => {
  const reply = await answerPhoneShopping({
    messages: [user('Will ₦500,000 cover an iPhone 16?')],
    currency: 'NGN',
    search: async () => [expensivePhone],
    inspect: async (slug) => ({
      name: expensivePhone.name,
      slug,
      currency: 'NGN',
      price: expensivePhone.price,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.text).toContain(
    'no matching option meets your ₦500,000 budget'
  );
});
