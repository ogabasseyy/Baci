import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { shoppingStateSchema } from '@/schemas/ekaette-shopping-state';
import { compileShoppingIntent } from './compile-shopping-intent';

const prior = {
  version: 1 as const,
  targets: [
    {
      model: 'iphone 15',
      storage: [256],
      colors: ['blue'],
      conditions: ['used' as const],
    },
  ],
  budget: { currency: 'NGN', amount: 600000, exclusive: true },
};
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
it('compiles two model-proposed options with explicit resets and a shared budget', () => {
  const intent = compileShoppingIntent(plan, 'NGN', prior);
  expect(intent?.targets).toEqual(['iphone 15', 'galaxy s24']);
  expect(intent?.selectionFor('iphone 15', 0)).toMatchObject({
    storage: [],
    colors: [],
    conditions: ['used'],
  });
  expect(intent?.selectionFor('galaxy s24', 1)).toMatchObject({
    storage: [256],
    colors: ['onyx black'],
  });
  expect(intent?.budget).toEqual({ amount: 600000, exclusive: true });
  expect(intent?.topic).toBe('camera specifications');
});

it('rejects a model-generated budget in a currency the storefront does not use', () => {
  expect(
    compileShoppingIntent(
      { ...plan, budget: { amount: 600000, exclusive: true, currency: 'USD' } },
      'NGN',
      prior
    )
  ).toBeNull();
});

it('applies a strict budget reference only to the selected phone', () => {
  const first = { currency: 'NGN', amount: 400_000, exclusive: false };
  const second = { ...first, amount: 700_000 };
  const comparison = {
    version: 1 as const,
    targets: [
      {
        model: 'iphone 15',
        storage: [],
        colors: [],
        conditions: ['used' as const],
        budget: first,
      },
      {
        model: 'galaxy s24',
        storage: [256],
        colors: ['onyx black'],
        conditions: [],
        budget: second,
      },
    ],
    budget: null,
  };
  const intent = compileShoppingIntent(
    {
      ...plan,
      intent: 'compare',
      budget: null,
      targets: plan.targets.map((target, reference) => ({
        ...target,
        reference,
      })),
    },
    'NGN',
    shoppingStateSchema.parse(comparison),
    'Compare them and keep the first one under my budget'
  );
  expect(intent?.selectionFor('iphone 15', 0).budget).toEqual({
    ...first,
    exclusive: true,
  });
  expect(intent?.selectionFor('galaxy s24', 1).budget).toEqual(second);
  expect(intent?.state.targets[0]?.budget?.exclusive).toBe(true);
});

it.each([
  [false, 700_000, true],
  [false, 400_000, true],
  [true, 400_000, false],
] as const)('remembers each phone’s initial ceiling through a strict refinement (%s, %s, %s)', (exclusive, amount, otherExclusive) => {
  const first = { currency: 'NGN', amount: 400_000, exclusive };
  const second = { ...first, amount, exclusive: otherExclusive };
  const original = compileShoppingIntent(
    {
      ...plan,
      intent: 'compare',
      budget: null,
      targets: plan.targets.map((target, index) => ({
        ...target,
        budget: index ? second : first,
      })),
    },
    'NGN'
  );
  const lookup = {
    ...plan,
    budget: null,
    targets: [{ ...plan.targets[0], reference: 0 }],
  };
  const strict = compileShoppingIntent(
    lookup,
    'NGN',
    original?.state,
    'Show the first one under my budget'
  );
  expect(strict?.state.targets[0]?.budget?.exclusive).toBe(true);
  const stored = shoppingStateSchema.parse(strict?.state);
  const again = compileShoppingIntent(
    lookup,
    'NGN',
    stored,
    'What about its camera?'
  );
  const restored = compileShoppingIntent(
    lookup,
    'NGN',
    again?.state,
    'Show it within my budget',
    [],
    second
  );
  expect(restored?.state.targets[0]?.budget).toEqual(first);
  expect(restored?.budget).toBeUndefined();
});

it.each([
  [400_000, false, false],
  [400_000, true, true],
  [500_000, false, true],
] as const)('restores legacy scoped state only for the matching transcript ceiling %s %s', (amount, exclusive, expected) => {
  const budget = { currency: 'NGN', amount: 400_000, exclusive: false };
  const saved = {
    version: 1 as const,
    targets: [{ ...prior.targets[0], budget }],
    budget: null,
  };
  const lookup = {
    ...plan,
    targets: [{ ...plan.targets[0], reference: 0 }],
    budget: null,
  };
  const legacy = {
    ...saved,
    targets: [{ ...prior.targets[0], budget: { ...budget, exclusive: true } }],
  };
  const original = compileShoppingIntent(
    lookup,
    'NGN',
    legacy,
    'Show it within my budget',
    [],
    { amount, exclusive }
  );
  expect(original?.state.targets[0]?.budget).toEqual({
    ...budget,
    exclusive: expected,
  });
  expect(original?.budget).toBeUndefined();
});

it('does not block the second phone when only the first has an unverified requirement', () => {
  const intent = compileShoppingIntent(
    { ...plan, intent: 'compare', priority: 'price' },
    'NGN',
    undefined,
    'Keep the first unlocked and the second new'
  );
  expect(intent?.selectionFor('iphone 15', 0).unverifiedRequirements).toBe(
    true
  );
  expect(
    intent?.selectionFor('galaxy s24', 1).unverifiedRequirements
  ).toBeUndefined();
});

it('holds back only the phone whose requirement the planner cannot verify', () => {
  const intent = compileShoppingIntent(
    {
      ...plan,
      targets: [
        { ...plan.targets[0], unverifiedRequirements: true },
        plan.targets[1],
      ],
    },
    'NGN',
    prior,
    'Compare iPhone 15 with no scratches on the corners against Galaxy S24'
  );
  expect(intent?.selectionFor('iphone 15', 0).unverifiedRequirements).toBe(
    true
  );
  expect(
    intent?.selectionFor('galaxy s24', 1).unverifiedRequirements
  ).toBeUndefined();
});

it('ranks an explicit feature preference even if the planner calls it a comparison', () => {
  const latest = 'Which has the better battery, iPhone 15 or Galaxy S24?';
  const intent = compileShoppingIntent(
    { ...plan, priority: 'battery', intent: 'compare' },
    'NGN',
    prior,
    latest
  );
  expect(intent).toMatchObject({ latest, qualitative: true });
});

it('keeps a non-shopping request out of the phone executor', () => {
  expect(
    compileShoppingIntent({ ...plan, intent: 'other' }, 'NGN', prior)
  ).toBeNull();
});

it('pins an ordinal reference to the matching previously displayed product ID', () => {
  const productId = '1181f79c-262a-4232-af7a-ed48ec2a8460';
  const reference = {
    ...plan,
    intent: 'lookup' as const,
    targets: [{ ...prior.targets[0], reference: 0 }],
  };
  const previous = { ...prior, productIds: [productId] };
  expect(
    compileShoppingIntent(reference, 'NGN', previous)?.productIdFor(0)
  ).toBe(productId);
  expect(
    compileShoppingIntent(
      {
        ...reference,
        targets: [{ ...reference.targets[0], model: 'iPhone 16' }],
      },
      'NGN',
      previous
    )?.productIdFor(0)
  ).toBeUndefined();
  expect(
    compileShoppingIntent(
      { ...reference, targets: [{ ...reference.targets[0], storage: [512] }] },
      'NGN',
      previous
    )?.productIdFor(0)
  ).toBeUndefined();
  expect(
    compileShoppingIntent(
      { ...reference, budget: { ...prior.budget, amount: 550000 } },
      'NGN',
      previous
    )?.productIdFor(0)
  ).toBeUndefined();
});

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
