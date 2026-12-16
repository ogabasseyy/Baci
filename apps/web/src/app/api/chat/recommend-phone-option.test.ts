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
function examplePair() {
  return [270000, 300000].map((price, index) => ({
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
}
it('explains the saving against the other model when asked why', async () => {
  const { recommendPhoneOption } = await import('./recommend-phone-option');
  const pair = examplePair();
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

it('labels the alternative condition when the quoted prices represent different grades', async () => {
  const { recommendPhoneOption } = await import('./recommend-phone-option');
  const [first, second] = examplePair();
  const reply = recommendPhoneOption(
    [
      first,
      {
        ...second,
        facts: {
          ...second.facts,
          offers: [{ price: 300000, gb: 64, condition: 'open_box' }],
        },
      },
    ],
    { use: 'savings', preferredGB: null },
    new Intl.NumberFormat('en-NG')
  );
  expect(reply?.text).toContain('used iPhone 11');
  expect(reply?.text).toContain('open box iPhone 12');
});
it('retains grounded reasoning and the verified exclusion when only one phone meets the budget', async () => {
  const { recommendPhoneOption } = await import('./recommend-phone-option');
  const [first] = examplePair();
  const explanation =
    'You can offload photos regularly to keep room for new ones.';
  const reply = recommendPhoneOption(
    [
      first,
      {
        products: [],
        line: 'The second phone exceeds your budget.',
        facts: {
          name: 'iPhone 12',
          line: '',
          storage: [],
          failure: 'over_budget',
        },
      },
    ],
    { use: 'cloud', preferredGB: 64 },
    new Intl.NumberFormat('en-NG'),
    { choice: 0, preferred: null, tiers: [64, null], explanation }
  );
  expect(reply?.text).toContain(explanation);
  expect(reply?.text).toContain('exceeds your budget');
  expect(reply?.events[0].products).toHaveLength(1);
});
it('keeps fallback capacity independent of a rejected comparison', async () => {
  const { recommendPhoneOption } = await import('./recommend-phone-option');
  const pair = examplePair().map((r) => ({
    ...r,
    facts: {
      ...r.facts,
      offers: [
        ...r.facts.offers,
        { gb: 128, price: 330000, condition: 'used' as const },
      ],
    },
  }));
  const result = recommendPhoneOption(
    pair,
    { use: 'everyday', preferredGB: null },
    new Intl.NumberFormat('en-NG'),
    { choice: 0, preferred: null, tiers: [512, 512] }
  );
  expect(result?.suggestion?.gb).toBe(128);
});
it('uses independent workload reasoning and verified storage differences when research is unavailable', async () => {
  const { recommendPhoneOption } = await import('./recommend-phone-option');
  const pair = examplePair();
  const advice = 'Test sustained gaming and check for overheating.';
  const answer = () =>
    recommendPhoneOption(
      pair,
      { use: 'large_files', preferredGB: 128 },
      new Intl.NumberFormat('en-NG'),
      {
        preferred: null,
        choice: 0,
        tiers: pair.map((r) => r.facts.offers[0].gb),
        explanation: 'The first offers more space.',
      },
      undefined,
      advice
    )?.text;
  expect(answer()).toContain(advice);
  expect(answer()).not.toContain('offers more space');
  expect(answer()).toContain('same storage');
  pair[0].facts.offers[0].gb = 256;
  expect(answer()).toContain('192 GB more');
});
