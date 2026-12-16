import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { carryTechnicalSuggestion } from './carry-technical-suggestion';
import { compileShoppingIntent } from './compile-shopping-intent';

const plan: ShoppingPlan = {
  intent: 'recommend',
  targets: [
    { model: 'iPhone 15', storage: [], colors: [], conditions: ['used'] },
    {
      model: 'Samsung Galaxy S24',
      storage: [256],
      colors: ['onyx black'],
      conditions: [],
    },
  ],
  budget: { currency: 'NGN', amount: 600000, exclusive: true },
  priority: 'camera',
};
it('remaps the previous pick across an unchanged technical comparison only', () => {
  const original = compileShoppingIntent(plan, 'NGN');
  if (!original) throw new Error('invalid fixture');
  const saved = {
    ...original.state,
    productIds: [
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ],
    suggestion: { index: 0, gb: 128, condition: 'used' as const },
  };
  const technical = {
    ...plan,
    intent: 'compare' as const,
    technicalDiscussion: true,
    targets: [plan.targets[1], plan.targets[0]],
  };
  const next = compileShoppingIntent(technical, 'NGN', saved);
  expect(next?.productIdFor(1)).toBe(saved.productIds[0]);
  expect(next?.carriedSuggestion).toEqual({ ...saved.suggestion, index: 1 });
  for (const change of [
    { budget: null },
    { targets: [{ ...plan.targets[1], storage: [128] }, plan.targets[0]] },
    { targets: [plan.targets[1], { ...plan.targets[0], conditions: [] }] },
    {
      targets: [
        plan.targets[1],
        { ...plan.targets[0], unverifiedRequirements: true },
      ],
    },
    { targets: [plan.targets[0], plan.targets[0]] },
    { intent: 'recommend' as const },
  ])
    expect(
      compileShoppingIntent({ ...technical, ...change }, 'NGN', saved)
        ?.carriedSuggestion
    ).toBeUndefined();
});

it('drops ambiguous mappings', () => {
  const state = compileShoppingIntent(plan, 'NGN')?.state;
  if (!state) throw new Error('invalid fixture');
  expect(
    carryTechnicalSuggestion(
      { ...plan, intent: 'compare', technicalDiscussion: true },
      state.targets,
      [0, 0],
      {
        ...state,
        suggestion: { index: 0, gb: 128 },
        productIds: ['first', 'second'],
      }
    )
  ).toBeUndefined();
});
it('remembers a single verified capacity through a technical lookup', () => {
  const single = { ...plan, targets: [plan.targets[0]] };
  const original = compileShoppingIntent(single, 'NGN');
  if (!original) throw Error();
  const saved = {
    ...original.state,
    productIds: ['22222222-2222-4222-8222-222222222222'],
    suggestion: { index: 0, gb: 256, condition: 'used' as const },
  };
  const next = compileShoppingIntent(
    { ...single, intent: 'lookup', technicalDiscussion: true },
    'NGN',
    saved
  );
  expect(next?.carriedSuggestion).toEqual(saved.suggestion);
  expect(next?.productIdFor(0)).toBe(saved.productIds[0]);
});
