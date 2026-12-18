import { expect, it } from 'vitest';
import { answerPhoneShopping } from '@/app/api/chat/ogabassey-phone-shopping';
import { compileShoppingIntent } from './compile-shopping-intent';
import { preserveShoppingBudgets } from './preserve-shopping-budgets';

const question =
  'Compare iPhone 16 under ₦550,000 with Galaxy S22 Ultra under ₦500,000';
const budget = { amount: 500000, exclusive: true, currency: 'NGN' };
const plan = {
  intent: 'compare' as const,
  targets: ['iPhone 16', 'Galaxy S22 Ultra'].map((model) => ({
    model,
    storage: [],
    colors: [],
    conditions: [],
  })),
  priority: 'price' as const,
  budget,
};

it('clears newly invented budgets and keeps only previously grounded budgets', () => {
  const withoutPrior = preserveShoppingBudgets(
    { ...plan, targets: plan.targets.map((target) => ({ ...target, budget })) },
    'Show me iPhone 16 in black',
    'NGN'
  );
  expect(withoutPrior?.budget).toBeNull();
  expect(withoutPrior?.targets.every((target) => !target.budget)).toBe(true);

  const first = preserveShoppingBudgets(plan, question, 'NGN', budget);
  const prior = first ? compileShoppingIntent(first, 'NGN')?.state : undefined;
  const changed = preserveShoppingBudgets(
    { ...plan, targets: plan.targets.map((target) => ({ ...target, budget })) },
    'Which is available in black?',
    'NGN',
    undefined,
    prior
  );
  const state = changed
    ? compileShoppingIntent(changed, 'NGN', prior)?.state
    : undefined;
  expect(state?.budget).toBeNull();
  expect(state?.targets.map((target) => target.budget?.amount)).toEqual([
    550000, 500000,
  ]);
});

it('keeps different price ceilings for each phone and carries them through a follow-up', async () => {
  const prepared = preserveShoppingBudgets(plan, question, 'NGN', budget);
  expect(prepared).not.toBeNull();
  if (!prepared) return;
  const intent = compileShoppingIntent(prepared, 'NGN');
  expect(intent?.state.budget).toBeNull();
  expect(intent?.state.targets.map(({ budget }) => budget?.amount)).toEqual([
    550000, 500000,
  ]);

  const followUp = compileShoppingIntent(
    {
      ...plan,
      budget: null,
      targets: plan.targets.map((target, reference) => ({
        ...target,
        reference,
      })),
    },
    'NGN',
    intent?.state
  );
  const reply = await answerPhoneShopping({
    messages: [{ role: 'user', content: 'Which one is cheaper?' }],
    plannedIntent: followUp ?? undefined,
    currency: 'NGN',
    search: async (query) => {
      const name = query.replace(/^samsung /, 'galaxy ');
      return [
        {
          id: name,
          slug: name.replaceAll(' ', '-'),
          name,
          brand: null,
          category: 'Phones',
          description: null,
          image_url: null,
          has_variants: false,
          manage_stock: true,
          stock: 3,
          price: 525000,
          status: 'active',
        },
      ];
    },
    inspect: async (slug) => ({
      name: slug.replaceAll('-', ' '),
      slug,
      currency: 'NGN',
      price: slug === 'iphone-16' ? 525000 : 475000,
      availability: 'in_stock',
      variants: [],
    }),
  });
  expect(reply?.events[0]?.products.map(({ slug }) => slug)).toEqual([
    'iphone-16',
    'galaxy-s22-ultra',
  ]);
});

it('clears old per-phone ceilings when the shopper gives one new shared ceiling', () => {
  const scoped = preserveShoppingBudgets(plan, question, 'NGN', budget);
  const prior = scoped
    ? compileShoppingIntent(scoped, 'NGN')?.state
    : undefined;
  const shared = preserveShoppingBudgets(
    plan,
    'My budget for either phone is ₦600,000',
    'NGN',
    { amount: 600000, exclusive: false }
  );
  const state = shared
    ? compileShoppingIntent(shared, 'NGN', prior)?.state
    : undefined;
  expect(state?.budget).toEqual({
    amount: 600000,
    exclusive: false,
    currency: 'NGN',
  });
  expect(state?.targets.every((target) => !target.budget)).toBe(true);
});

it.each([
  'Compare them, but keep the first one under ₦500,000',
  'For the first phone, keep it under ₦500,000; leave the second as before',
  'Keep the cost under ₦500,000 for the first phone; leave the second as before',
])('applies an ordinal ceiling only to the referenced phone in %s', (question) => {
  const preferred = preserveShoppingBudgets(
    {
      ...plan,
      budget: null,
      targets: plan.targets.map((target, reference) => ({
        ...target,
        reference,
        ...(reference === 0 ? { budget } : {}),
      })),
    },
    question,
    'NGN',
    budget
  );
  expect(preferred?.budget).toBeNull();
  expect(preferred?.targets.map((target) => target.budget?.amount)).toEqual([
    500000,
    undefined,
  ]);
});
