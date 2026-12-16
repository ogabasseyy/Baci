import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';

const phone = { model: 'iPhone 15', colors: [], conditions: [], storage: [] };
it('ignores impossible positional hints on a first turn only for a fully grounded recommendation', () => {
  const plan: ShoppingPlan = {
    budget: null,
    intent: 'recommend',
    priority: 'performance',
    targets: [
      { ...phone, reference: 0 },
      { ...phone, model: 'iPhone 16', reference: 1 },
    ],
  };
  const valid = groundPhoneShoppingPlan({
    plan,
    semanticPlan: true,
    latest: 'iPhone 15 or 16 for gaming?',
  });
  expect(valid?.targets.map((t) => t.reference)).toEqual([
    undefined,
    undefined,
  ]);
  expect(
    groundPhoneShoppingPlan({
      plan,
      semanticPlan: true,
      latest: 'iPhone 15 or 17 for gaming?',
    })
  ).toBeNull();
  expect(
    groundPhoneShoppingPlan({ plan, semanticPlan: true, latest: 'Which one?' })
  ).toBeNull();
});
it('keeps conditions tied to saved models for a technical detour in reverse order', () => {
  const targets = ['iphone 12', 'iphone 13'].map((model, reference) => ({
    ...phone,
    model,
    reference,
  }));
  const prior = {
    version: 1 as const,
    budget: null,
    targets: targets.map(({ model }) => ({
      ...phone,
      model,
      conditions: ['used' as const],
    })),
  };
  const result = groundPhoneShoppingPlan({
    latest: 'What’s new in the iPhone 13 camera compared with the iPhone 12?',
    prior,
    semanticPlan: true,
    plan: {
      intent: 'compare',
      priority: 'camera',
      technicalDiscussion: true,
      budget: null,
      targets,
    },
  });
  expect(
    result?.targets.map((t) => [t.model, t.conditions, t.reference])
  ).toEqual([
    ['iphone 13', ['used'], 1],
    ['iphone 12', ['used'], 0],
  ]);
});
it('lets an explicit condition reset take precedence over a technical detour', () => {
  const targets = ['iphone 12', 'iphone 13'].map((model, reference) => ({
    ...phone,
    model,
    reference,
  }));
  const prior = {
    version: 1 as const,
    budget: null,
    targets: targets.map(({ model }) => ({
      ...phone,
      model,
      conditions: ['used' as const],
    })),
  };
  const result = groundPhoneShoppingPlan({
    latest: 'Compare their cameras, any condition',
    prior,
    semanticPlan: true,
    plan: {
      intent: 'compare',
      priority: 'camera',
      technicalDiscussion: true,
      budget: null,
      targets,
    },
  });
  expect(result?.targets.map((t) => t.conditions)).toEqual([[], []]);
});
it('uses explicitly attached conditions over stale ones in technical comparisons', () => {
  const targets = ['iphone 12', 'iphone 13'].map((model, reference) => ({
    ...phone,
    model,
    reference,
  }));
  const prior = {
    version: 1 as const,
    budget: null,
    targets: targets.map(({ model }) => ({
      ...phone,
      model,
      conditions: ['new' as const],
    })),
  };
  const result = groundPhoneShoppingPlan({
    latest: 'Compare the cameras of used iPhone 12 and used iPhone 13',
    prior,
    semanticPlan: true,
    plan: {
      intent: 'compare',
      priority: 'camera',
      technicalDiscussion: true,
      budget: null,
      targets,
    },
  });
  expect(result?.targets.map((t) => t.conditions)).toEqual([
    ['used'],
    ['used'],
  ]);
});

it.each([
  [
    'Which used iPhone is better for long gaming sessions under ₦400k, 12 or 13?',
    true,
  ],
  ['Which used iPhone is better, 12 or 14?', false],
  ['Which iPhone can I finance for 12 or 13 months?', false],
  ['Which phone would you choose, 12 or 13?', false],
  ['Which iPhone is better, 12 or 13 Pro?', false],
] as const)('checks independently supplied family and paired identifiers in %s', (latest, valid) => {
  const grounded = groundPhoneShoppingPlan({
    latest,
    semanticPlan: true,
    plan: {
      intent: 'recommend',
      priority: 'performance',
      budget: null,
      targets: ['iPhone 12', 'iPhone 13'].map((model) => ({ ...phone, model })),
    },
  });
  expect(Boolean(grounded)).toBe(valid);
});
