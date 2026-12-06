import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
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
      { ...plan.targets[0], model: 'iphone 15', budget: first },
      { ...plan.targets[1], model: 'galaxy s24', budget: second },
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
    comparison,
    'Compare them and keep the first one under my budget'
  );
  expect(intent?.selectionFor('iphone 15', 0).budget).toEqual({
    ...first,
    exclusive: true,
  });
  expect(intent?.selectionFor('galaxy s24', 1).budget).toEqual(second);
  expect(intent?.state.targets[0]?.budget?.exclusive).toBe(true);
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
