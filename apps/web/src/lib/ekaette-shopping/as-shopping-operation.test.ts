import { expect, it } from 'vitest';
import { proposedActionSchema } from '@/schemas/ekaette-proposed-action';
import { asShoppingOperation } from './as-shopping-operation';
import { resolveShoppingAction } from './resolve-shopping-action';

const item = { model: 'iphone 15', conditions: [], storage: [], colors: [] };
const previous = { version: 1 as const, targets: [item], budget: null };
const selected = { ...item, reference: 0, anchor: 'saved' };
const lookup = {
  intent: 'lookup',
  priority: 'price',
  targets: [selected],
  budget: null,
};
it('normalizes an empty provider reference for a new item and keeps its own unit question', () => {
  const raw = {
    ...lookup,
    targets: [
      { ...item, anchor: 'named', reference: null, unitHealth: 'question' },
    ],
  };
  const parsed = proposedActionSchema.parse(raw);
  expect(parsed.targets[0].reference).toBeUndefined();
  expect(resolveShoppingAction(parsed, 'iphone 15', 'NGN')?.unitHealth).toBe(
    'question'
  );
});
it.each([
  'lookup',
  'compare',
])('requires an addressable choice before accepting %s', (intent) => {
  expect(
    proposedActionSchema.safeParse({ ...lookup, intent, targets: [] }).success
  ).toBe(false);
});
it('only optimizes an unchanged, identified read', () => {
  const result = asShoppingOperation(
    proposedActionSchema.parse({ ...lookup, unchangedSelection: true }),
    previous
  );
  expect(result).toMatchObject({
    intent: 'recheck',
    readAnchor: 'saved',
    selectionIndex: 0,
  });
  for (const edit of [
    { unitHealth: 'question' },
    { budget: null },
    { colors: ['blue'] },
    { storage: [256] },
    { unverifiedRequirements: false },
    { clear: ['storage'] },
    { excludeConditions: ['used'] },
    { model: 'iphone 12' },
  ]) {
    const proposal = proposedActionSchema.parse({
      ...lookup,
      targets: [{ ...selected, ...edit }],
    });
    expect(asShoppingOperation(proposal, previous)).toEqual(proposal);
  }
});
it('materializes an explanation from the checked comparison without asking the model to reproduce it', () => {
  const prior = {
    ...previous,
    suggestion: { index: 1, gb: 256 },
    targets: [item, { ...item, model: 'iphone 16' }],
    productIds: ['id-first', 'id-second'],
  };
  const explain = proposedActionSchema.parse({
    ...lookup,
    intent: 'recommend',
    buyingGoal: { use: 'growth', preferredGB: 256, explain: true },
    targets: [],
  });
  const op = asShoppingOperation(explain, prior);
  expect(op.targets.map((t) => [t.reference, t.model])).toEqual([
    [0, 'iphone 15'],
    [1, 'iphone 16'],
  ]);
  expect(asShoppingOperation(explain, previous).intent).toBe('clarify');
});
it('does not pin the requested dimension when inspecting the options of a recommendation', () => {
  const prior = {
    ...previous,
    suggestion: { index: 0, gb: 256, condition: 'used' as const },
  };
  const op = asShoppingOperation(
    proposedActionSchema.parse({
      ...lookup,
      targets: [
        {
          ...selected,
          anchor: 'recommendation',
          availableOptions: 'storage',
          reuse: ['storage', 'conditions'],
          storage: [256],
        },
      ],
    }),
    prior
  );
  const result = resolveShoppingAction(
    op,
    'What other capacities come in that finish?',
    'NGN',
    prior
  );
  expect(result?.query[0]).toMatchObject({ storage: [], conditions: ['used'] });
  expect(result?.saved[0].storage).toEqual([]);
});
it('an echoed budget is not an edit on an explanation or read', () => {
  const budget = { amount: 600000, currency: 'NGN', exclusive: true };
  const prior = {
    ...previous,
    budget,
    productIds: ['id-first'],
    suggestion: { index: 0, gb: 128 },
  };
  const explain = proposedActionSchema.parse({
    ...lookup,
    intent: 'recommend',
    budget,
    targets: [],
    buyingGoal: { use: 'photo_library', explain: true, preferredGB: 128 },
  });
  expect(asShoppingOperation(explain, prior).targets[0]?.reference).toBe(0);
  expect(
    asShoppingOperation(
      { ...explain, budget: { ...budget, exclusive: false } },
      prior
    ).intent
  ).toBe('clarify');
  expect(
    asShoppingOperation(
      proposedActionSchema.parse({
        ...lookup,
        budget,
        unchangedSelection: true,
      }),
      prior
    ).intent
  ).toBe('recheck');
});
it('keeps item limits intact when a second provider echoes their common limit at the top level', () => {
  const budget = { amount: 600000, currency: 'NGN', exclusive: true };
  const prior = {
    ...previous,
    targets: [
      { ...item, budget },
      { ...item, model: 'iphone 13', budget },
    ],
  };
  const next = proposedActionSchema.parse({
    ...lookup,
    budget,
    targets: [{ ...selected, availableOptions: 'storage' }],
  });
  expect(asShoppingOperation(next, prior).budget).toBeNull();
  const distinct = { ...prior, targets: [{ ...item, budget }, item] };
  expect(asShoppingOperation(next, distinct).budget).toEqual(budget);
  const fresh = proposedActionSchema.parse({
    ...lookup,
    budget,
    targets: [{ ...item, anchor: 'named' }],
  });
  expect(asShoppingOperation(fresh, prior).budget).toEqual(budget);
});
it('pins reads of a recommended listing with no preferred condition', () => {
  const prior = {
    ...previous,
    suggestion: { index: 0, gb: 128 },
    productIds: ['id-first'],
  };
  const read = proposedActionSchema.parse({
    ...lookup,
    unchangedSelection: true,
    targets: [{ ...selected, anchor: 'recommendation', reuse: ['storage'] }],
  });
  expect(asShoppingOperation(read, prior)).toMatchObject({
    intent: 'recheck',
    readAnchor: 'recommendation',
    selectionIndex: 0,
  });
});
it('keeps the recommendation on the same listing across catalog spelling variants', () => {
  const prior = {
    ...previous,
    targets: [{ ...item, model: 'galaxy s24' }],
    suggestion: { index: 0, gb: 128, condition: 'used' as const },
  };
  const op = proposedActionSchema.parse({
    ...lookup,
    unchangedSelection: true,
    targets: [
      {
        ...selected,
        model: 'Samsung Galaxy S24',
        anchor: 'recommendation',
        reuse: ['storage', 'conditions'],
      },
    ],
  });
  expect(asShoppingOperation(op, prior).intent).toBe('recheck');
});

it('accepts an unused empty inspection list without weakening an advice request', () => {
  expect(
    proposedActionSchema.parse({ ...lookup, checks: [] }).checks
  ).toBeUndefined();
  const advice = { ...lookup, intent: 'advice', targets: [] };
  expect(proposedActionSchema.safeParse(advice).success).toBe(false);
  expect(
    proposedActionSchema.safeParse({ ...advice, checks: [] }).success
  ).toBe(false);
  expect(
    proposedActionSchema.safeParse({ ...advice, checks: ['battery'] }).success
  ).toBe(true);
  expect(
    proposedActionSchema.safeParse({ ...lookup, checks: ['irrelevant'] })
      .success
  ).toBe(false);
});
it('retains a repeated shared limit when the provider sends a null item limit', () => {
  const budget = { amount: 500000, exclusive: false, currency: 'NGN' };
  const prior = { ...previous, budget };
  const proposed = proposedActionSchema.parse({
    ...lookup,
    budget,
    targets: [{ ...selected, storage: [256], budget: null }],
  });
  const action = asShoppingOperation(proposed, prior);
  expect(
    resolveShoppingAction(action, '256GB for the same budget', 'NGN', prior)
      ?.plan.budget
  ).toEqual(budget);
});

it.each([
  undefined,
  ['storage'],
  ['conditions'],
])('keeps an unchanged recommendation exact even with partial reuse %j', (reuse) => {
  const prior = {
    ...previous,
    suggestion: { index: 0, gb: 256, condition: 'used' as const },
    productIds: ['original'],
  };
  const proposed = proposedActionSchema.parse({
    ...lookup,
    unchangedSelection: true,
    targets: [{ ...selected, anchor: 'recommendation', reuse }],
  });
  expect(asShoppingOperation(proposed, prior)).toMatchObject({
    intent: 'recheck',
    readAnchor: 'recommendation',
    selectionIndex: 0,
  });
});
it.each([
  { storage: [256] },
  { conditions: ['used'] },
  { conditions: ['used'], storage: [256] },
])('normalizes partial echoes of an unchanged recommended listing %o', (echo) => {
  const prior = {
    ...previous,
    productIds: ['original'],
    suggestion: { index: 0, gb: 256, condition: 'used' as const },
  };
  const result = asShoppingOperation(
    proposedActionSchema.parse({
      ...lookup,
      unchangedSelection: true,
      targets: [{ ...selected, anchor: 'recommendation', ...echo }],
    }),
    prior
  );
  expect(result.intent).toBe('recheck');
});
it('does not let a null priority bypass the explicit read contract', () => {
  const proposal = proposedActionSchema.parse({ ...lookup, priority: null });
  expect(asShoppingOperation(proposal, previous).intent).toBe('clarify');
});

it('retains an expressly repeated budget when starting a fresh buying decision', () => {
  const budget = { amount: 300000, currency: 'NGN', exclusive: true };
  const proposal = proposedActionSchema.parse({
    intent: 'clarify',
    priority: null,
    targets: [],
    budget,
    continuesDecision: false,
    missingDecisionInput: 'use',
  });
  expect(asShoppingOperation(proposal, { ...previous, budget }).budget).toEqual(
    budget
  );
});
