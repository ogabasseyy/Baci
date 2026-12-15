import { expect, it } from 'vitest';
import { compileShoppingIntent } from '@/lib/ekaette-shopping/compile-shopping-intent';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { answerPhoneShopping } from './ogabassey-phone-shopping';

const goal = { use: 'photo_library', preferredGB: 128 } as const;
async function ask(
  intent: ShoppingPlan['intent'],
  buyingGoal: ShoppingPlan['buyingGoal'],
  limit = 400000,
  content = 'How much space makes sense for us?'
) {
  const plannedIntent = compileShoppingIntent(
    {
      intent,
      priority: 'storage',
      budget: { currency: 'NGN', amount: limit, exclusive: true },
      buyingGoal,
      targets: [
        {
          model: 'iphone 12',
          colors: ['blue'],
          conditions: ['used'],
          storage: [],
        },
      ],
    },
    'NGN',
    undefined,
    content
  );
  if (!plannedIntent) throw Error('unexpected plan');
  return answerPhoneShopping({
    plannedIntent,
    currency: 'NGN',
    messages: [{ role: 'user', content }],
    search: async () => [
      {
        id: '395dcde4-95a2-482d-9842-a8c625c14280',
        name: 'iPhone 12',
        slug: 'iphone-12',
        price: 100000,
        category: 'Phones',
        brand: 'Apple',
        status: 'active',
        stock: 1,
        manage_stock: true,
        has_variants: true,
        description: null,
        image_url: null,
      },
    ],
    inspect: async () => ({
      name: 'iPhone 12',
      slug: 'iphone-12',
      currency: 'NGN',
      price: 100000,
      availability: 'in_stock',
      variants: [
        [64, 270000, 'Blue'],
        [128, 320000, 'Blue'],
        [256, 340000, 'Blue'],
        [256, 100000, 'Red'],
        [512, 350000, 'Blue'],
      ].map(([gb, price, color], index) => ({
        id: `e5610dc3-2768-43a9-bcee-64c81632117${index}`,
        price: Number(price),
        condition: 'used' as const,
        availability:
          gb === 512 ? ('out_of_stock' as const) : ('in_stock' as const),
        attributes: { storage: `${gb} GB`, color: String(color) },
      })),
    }),
  });
}
it('makes a concrete pick with a real upgrade cost and leaves the cart untouched', async () => {
  const reply = await ask('recommend', goal);
  expect(reply?.text).toMatch(/I’d pick .*128 GB/);
  expect(reply?.text).toContain('320,000');
  expect(reply?.text).toContain('20,000 more');
  expect(reply?.text).not.toMatch(/100,000|512 GB|Colors:|Storage:/);
  expect(reply?.events[0].products[0].selection).toBeUndefined();
});
it('lets the semantic plan change the decision for identical words', async () => {
  expect(
    (await ask('recommend', { use: 'large_files', preferredGB: 256 }))?.text
  ).toMatch(/I’d pick .*256 GB/);
  expect(
    (await ask('recommend', { use: 'savings', preferredGB: null }))?.text
  ).toMatch(/I’d pick .*64 GB/);
});
it('respects strict limits without pretending a smaller option meets the goal', async () => {
  const reply = await ask(
    'recommend',
    { use: 'large_files', preferredGB: 256 },
    340000
  );
  expect(reply?.text).toContain('128 GB');
  expect(reply?.text).not.toContain('340,000');
  expect(reply?.text).toContain('compromise');
});
it('does not push advice into a lookup or unavailable result', async () => {
  expect(
    (await ask('lookup', goal, 400000, 'Please do not recommend anything'))
      ?.text
  ).toContain('Storage:');
  const reply = await ask('recommend', goal, 270000);
  expect(reply?.events).toEqual([]);
  expect(reply?.text).not.toContain('I’d pick');
});
it('quotes the suggested tier on the card and compares the nearest alternative', async () => {
  const reply = await ask('recommend', {
    use: 'photo_library',
    preferredGB: 256,
  });
  expect(reply?.text).toContain('Blue');
  expect(reply?.text).toContain('128 GB');
  expect(reply?.text).not.toContain('64 GB');
  expect(reply?.events[0].products[0].price).toBe(340000);
});
it('does not steer a shopper to even less storage when already constrained', async () => {
  expect(
    (await ask('recommend', { use: 'large_files', preferredGB: 256 }, 340000))
      ?.text
  ).not.toContain('64 GB');
});
it('explains the saving against the other model when asked why', async () => {
  const { recommendPhoneOption } = await import('./recommend-phone-option');
  const pair = [270000, 300000].map((price, index) => ({
    productName: `iPhone ${11 + index}`,
    line: '',
    products: [
      {
        id: `e3ff4382-f0b8-41ab-8098-fc3ad68b40a${index}`,
        name: `iPhone ${11 + index}`,
        price,
        stock: 1,
        manage_stock: true,
        status: 'active' as const,
        category: 'Phones',
        brand: 'Apple',
        description: null,
        slug: 'phone',
        image_url: null,
        has_variants: true,
      },
    ],
    facts: {
      min: price,
      name: 'Phone',
      line: '',
      storage: [64],
      offers: [{ price, gb: 64, condition: 'used' as const }],
    },
  }));
  const reply = recommendPhoneOption(
    pair,
    { use: 'savings', preferredGB: null, explain: true },
    new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' })
  );
  expect(reply?.text).toContain('30,000');
  expect(reply?.text).toContain('iPhone 12');
  expect(reply?.text).not.toContain('I’d pick');

  const tiers = pair.map((r, i) => ({
    ...r,
    facts: {
      ...r.facts,
      offers: [
        ...r.facts.offers,
        { gb: 128, condition: 'used' as const, price: 320000 + 10000 * i },
      ],
    },
  }));
  const compared = recommendPhoneOption(
    tiers,
    goal,
    new Intl.NumberFormat('en-NG')
  );
  expect(compared?.events[0].products.map((p) => p.price)).toEqual([
    320000, 330000,
  ]);
  pair[1].products[0].id = pair[0].products[0].id;
  pair[1].facts.offers[0].gb = 128;
  const same = recommendPhoneOption(
    pair,
    { use: 'savings', preferredGB: null },
    new Intl.NumberFormat('en-NG')
  );
  expect(same?.events[0].products[0].price).toBe(270000);
  expect(same?.suggestion?.index).toBe(0);
});
