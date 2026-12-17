import './run-phone-shopping-turn.test-support';
import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileShoppingIntent } from './compile-shopping-intent';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';
import { phoneTurnFixture } from './run-phone-shopping-turn.test-support';

const { options, user, mock } = phoneTurnFixture;
const phone = {
  model: 'iphone 15',
  colors: [],
  storage: [],
  conditions: ['used' as const],
};
const prior: ShoppingState = {
  version: 1,
  targets: [phone],
  suggestion: { index: 0, gb: 256, condition: 'used' },
  budget: { amount: 600000, currency: 'NGN', exclusive: false },
};
const plan: ShoppingPlan = {
  intent: 'recommend',
  priority: 'price',
  targets: [{ ...phone, reference: 0 }],
  budget: { amount: 500000, exclusive: false, currency: 'NGN' },
};

it.each([
  'My budget has dropped to ₦500,000. Does your choice still work?',
  'The budget my partner agreed to is ₦500k.',
])('reconciles one independently verified ceiling with an active choice: %s', async (content) => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user(content)],
    prior,
    decision: { plan, admitted: true },
  });
  expect(turn?.state?.budget).toEqual(plan.budget);
  expect(mock.search).toHaveBeenCalled();
});

it.each([
  'My budget has changed to ₦500k to ₦700k',
  'My budget has changed to $500000',
  'My budget has changed to ₦500k USD',
  'My budget has changed to ₦500k-600k',
  'My budget has changed to ₦50,00',
  'My budget has changed to ₦400k',
  'My budget has changed to ₦500k or 600000',
])('does not promote a conflicting amount: %s', async (content) => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user(content)],
    prior,
    decision: { plan, admitted: true },
  });
  expect(turn?.state?.budget).not.toEqual(plan.budget);
  expect(mock.search).not.toHaveBeenCalled();
});

it.each([
  ['iphone', 12, 13],
  ['pixel', 7, 8],
] as const)('grounds a shared %s family, condition and two detached IDs', (family, a, b) => {
  const pair = [a, b].map((id) => ({ ...phone, model: `${family} ${id}` }));
  const result = groundPhoneShoppingPlan({
    latest: `Which used ${family} would you buy for photos under ₦400k, the ${a} or the ${b}?`,
    semanticPlan: true,
    plan: { ...plan, targets: pair },
  });
  expect(result?.targets).toMatchObject(pair);
});

function refine(
  latest: string,
  quote: string,
  color: string,
  storage: number[],
  saved = prior
) {
  return groundPhoneShoppingPlan({
    latest,
    prior: saved,
    plan: {
      ...plan,
      intent: 'lookup',
      priority: 'stock',
      budget: null,
      targets: [
        {
          ...phone,
          reference: 0,
          colors: [color],
          storage,
          optionEvidence: { colors: quote },
        },
      ],
    },
  });
}
it('keeps sizes open across questions', () => {
  expect(
    refine(
      'Do you have it in blue? What sizes are available?',
      'it in blue',
      'blue',
      []
    )?.targets[0].storage
  ).toEqual([]);
});
it('replaces the prior finish', () => {
  expect(
    refine('I prefer blue instead of black.', 'I prefer blue', 'blue', [], {
      ...prior,
      targets: [{ ...phone, colors: ['black'] }],
    })?.targets[0].colors
  ).toEqual(['blue']);
});
it.each([
  'Which iPhone, the 12 Pro or the 13?',
  'Which iPhone, 12 months or 13?',
  'Which iPhone, 12 GB or 13?',
  'Which iPhone, the 12 or the 13 Pro?',
])('does not strip qualifiers from %s', (latest) => {
  const result = groundPhoneShoppingPlan({
    latest,
    semanticPlan: true,
    plan: {
      ...plan,
      targets: ['iphone 12', 'iphone 13'].map((model) => ({ ...phone, model })),
    },
  });
  expect(result).toBeNull();
});
it('accepts scoped evidence even when the planner quotes only the changed axis', () => {
  expect(
    refine(
      'Same capacity but in green please.',
      'in green please',
      'green',
      [256]
    )?.targets[0]
  ).toMatchObject({ storage: [256], colors: ['green'] });
});
it.each([
  'Are there red flags I should know about?',
  'Same size but not red please.',
])('does not turn incidental or negated finishes into choices: %s', (latest) => {
  expect(
    refine(latest, latest, 'red', [256])?.targets[0].colors ?? []
  ).not.toContain('red');
});

it('keeps the recommended config when a lookup echoes an empty comparison peer', async () => {
  const other = { model: 'iphone 12', colors: [], storage: [], conditions: [] };
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('Do you have the one you recommended in blue?')],
    prior: {
      ...prior,
      targets: [other, phone],
      suggestion: { index: 1, gb: 256, condition: 'used' },
    },
    decision: {
      admitted: true,
      plan: {
        intent: 'lookup',
        priority: 'stock',
        budget: null,
        targets: [
          other,
          {
            ...phone,
            reference: 1,
            colors: ['blue'],
            optionEvidence: { colors: 'the one you recommended in blue' },
          },
        ],
      },
    },
  });
  expect(turn?.state?.targets).toMatchObject([
    { ...phone, storage: [256], colors: ['blue'] },
  ]);
});

it('grounds a reason for the active recommendation after a budget change', () => {
  const productId = '61e67433-b3b8-42ec-8875-c83e0e7f377a';
  const saved: ShoppingState = {
    ...prior,
    targets: [phone, { ...phone, model: 'iphone 13' }],
    focusedIndex: 0,
    productIds: [productId, '89c63cbe-8524-418c-9097-a0b61f9e8ea7'],
  };
  const explanation = groundPhoneShoppingPlan({
    latest: 'Why that one?',
    semanticPlan: true,
    prior: saved,
    plan: {
      ...plan,
      budget: prior.budget,
      buyingGoal: { use: 'everyday', preferredGB: 256, explain: true },
    },
  });
  expect(explanation?.targets).toMatchObject([phone]);
  expect(
    explanation &&
      compileShoppingIntent(explanation, 'NGN', saved, 'Why that one?')
        ?.previousPick
  ).toMatchObject({ productId, gb: 256, condition: 'used' });
});

it.each([
  'I prefer blue. What storage sizes are available?',
  'Show me all storage sizes in blue.',
  'Do you have it in blue? What storage is available?',
  'I prefer blue, and how much is it?',
])('leaves capacity and condition open for %s', (latest) => {
  const result = refine(latest, latest, 'blue', [], {
    ...prior,
    targets: [{ ...phone, conditions: [] }],
  });
  expect(result?.targets[0]).toMatchObject({
    colors: ['blue'],
    conditions: [],
    storage: [],
  });
});

it('keeps the tier when a single referenced pick is requested without an echoed storage value', () => {
  expect(
    refine(
      'Do you have the one you recommended in blue?',
      'the one you recommended in blue',
      'blue',
      []
    )?.targets[0].storage
  ).toEqual([256]);
});
it('does not narrow a pair to one capacity just because a colour is requested', () => {
  expect(
    refine('I prefer blue instead.', 'I prefer blue', 'blue', [], {
      ...prior,
      targets: [phone, { ...phone, model: 'pixel 8' }],
    })?.targets[0].storage
  ).toEqual([]);
});
it('preserves strictness on a recovered ceiling', async () => {
  const { reconcileShoppingBudget } = await import(
    './reconcile-shopping-budget'
  );
  expect(
    reconcileShoppingBudget(
      'My budget has dropped to ₦500k. Can I get it under that budget?',
      'NGN',
      plan
    ).price?.exclusive
  ).toBe(true);
});
it('recognizes a finish attached to a reference', () => {
  expect(
    refine('I prefer blue for this one.', 'I prefer blue', 'blue', [])
      ?.targets[0].colors
  ).toEqual(['blue']);
});
it('does not restrict available storage options', () => {
  expect(
    refine(
      'Do you have it in blue? What storage options are available?',
      'it in blue',
      'blue',
      []
    )?.targets[0].storage
  ).toEqual([]);
});
