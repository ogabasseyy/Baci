import { expect, it } from 'vitest';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileResolvedAction } from './compile-resolved-action';
import { resolveShoppingAction } from './resolve-shopping-action';

const budget = { amount: 500000, currency: 'NGN', exclusive: true };
const item = { model: 'iphone 13', storage: [], colors: [], conditions: [] };
const first = { ...item, anchor: 'saved', reference: 0 };
const second = { ...first, model: 'iphone 12', reference: 1 };
const fresh = { ...item, model: 'galaxy s24', anchor: 'named' };
const prev: ShoppingState = {
  version: 1,
  budget,
  targets: [item, { ...item, model: second.model }],
};
const lookup = { intent: 'lookup', priority: 'stock', budget: null };
const resolve = (targets: object[], prior = prev) =>
  resolveShoppingAction(
    { ...lookup, targets },
    'Show me Galaxy S24',
    'NGN',
    prior
  );
it('a replacement does not inherit the earlier phone ceiling', () => {
  const result = resolve([fresh]);
  expect(result?.plan.budget).toBeNull();
  expect(result?.query[0].budget).toBeUndefined();
});
it('materializes a shared ceiling only on retained targets during comparison expansion', () => {
  const result = resolve([first, fresh]);
  expect(result?.plan.budget).toBeNull();
  expect(result?.query.map((t) => t.budget)).toEqual([budget, undefined]);
});
it('applies a scoped removal without a shared fallback or loss of the peer’s bound', () => {
  const result = resolve([{ ...first, budget: null }, second]);
  expect(result?.plan.budget).toBeNull();
  expect(result?.query.map((t) => t.budget)).toEqual([undefined, budget]);
  expect(result?.saved.map((t) => t.budget)).toEqual([undefined, budget]);
});
it('can inspect all sizes without changing an existing storage preference or filtering by the selected variant', () => {
  const selected = {
    ...prev,
    targets: [{ ...item, storage: [128], colors: ['blue'] }],
    selectedSkus: [
      {
        variantId: '22222222-2222-4222-8222-222222222222',
        productId: '33333333-3333-4333-8333-333333333333',
      },
    ],
  };
  const result = resolve([{ ...first, availableOptions: 'storage' }], selected);
  if (!result) throw new Error('missing lookup');
  expect(result.query[0]).toMatchObject({ storage: [], colors: ['blue'] });
  expect(result.saved[0].storage).toEqual([128]);
  const intent = compileResolvedAction(
    result,
    selected,
    'What other capacities are available?'
  );
  expect(intent?.selectionFor(item.model)).not.toHaveProperty('variantId');
  expect(intent?.state.selectedSkus).toEqual(selected.selectedSkus);
});
it('never drops a fresh shared limit when optional target limits arrive as null', () => {
  const result = resolveShoppingAction(
    { ...lookup, budget, targets: [{ ...fresh, budget: null }] },
    'Galaxy S24, under 500k',
    'NGN'
  );
  expect(result?.plan.budget).toEqual(budget);
});
it('resolves an unambiguous saved spending limit and rejects mixed limits', () => {
  const target = { ...item, budget };
  const saved = { ...prev, targets: [target], budget: null };
  const op = { ...lookup, needsBudget: true, targets: [fresh] };
  for (const amount of [budget, null]) {
    expect(
      resolveShoppingAction(
        { ...op, budget: amount },
        'Galaxy S24 within that same budget',
        'NGN',
        saved
      )?.plan.budget
    ).toEqual(budget);
  }
  expect(
    resolveShoppingAction(op, 'Galaxy S24 within that same budget', 'NGN', {
      ...saved,
      targets: [target, { ...item, budget: { ...budget, amount: 300000 } }],
    })
  ).toBeNull();
});
it('an echoed recommendation is not a condition restriction', () => {
  const saved = {
    ...prev,
    targets: [item],
    suggestion: { index: 0, gb: 256, condition: 'used' as const },
  };
  const result = resolveShoppingAction(
    {
      ...lookup,
      targets: [
        {
          ...first,
          anchor: 'recommendation',
          storage: [256],
          conditions: ['used'],
          colors: ['blue'],
        },
      ],
    },
    'Your pick in blue?',
    'NGN',
    saved
  );
  expect(result?.query[0]).toMatchObject({
    conditions: ['used'],
    storage: [256],
  });
  expect(result?.saved[0]).toMatchObject({ conditions: [], storage: [] });
});
it('can compare distinct configurations of a single saved model', () => {
  const compare = (size: number) =>
    resolveShoppingAction(
      {
        ...lookup,
        intent: 'compare',
        targets: [
          { ...first, storage: [128] },
          { ...first, storage: [size] },
        ],
      },
      'Compare the 128 and 256GB configurations',
      'NGN',
      { ...prev, targets: [item] }
    );
  expect(compare(256)?.query.map((t) => t.storage)).toEqual([[128], [256]]);
  expect(compare(128)).toBeNull();
});

it('keeps the untouched peer and its budget after one scoped removal', async () => {
  const { rememberCheckedChoice } = await import('./remember-checked-choice');
  const before = { ...prev, productIds: ['one', 'two'] };
  const resolved = resolve([{ ...first, budget: null }], before);
  if (!resolved) throw Error('no resolution');
  const after = rememberCheckedChoice(before, resolved, {
    version: 1,
    targets: resolved.saved,
    productIds: ['one'],
    budget: resolved.plan.budget,
  });
  expect(after.targets).toEqual([item, { ...before.targets[1], budget }]);
  expect(after.productIds).toEqual(before.productIds);
  expect(after.budget).toBeNull();
});

it('keeps a concrete changed option when a provider also proposes listing the same dimension', () => {
  const before = { ...prev, targets: [{ ...item, colors: ['red'] }] };
  const check = (colors: string[]) =>
    resolveShoppingAction(
      {
        ...lookup,
        targets: [{ ...first, colors, availableOptions: 'colors' }],
      },
      'What about yellow?',
      'NGN',
      before
    );
  expect(check(['yellow'])?.query[0].colors).toEqual(['yellow']);
  expect(check([])?.query[0].colors).toEqual([]);
  expect(check([])?.saved[0].colors).toEqual(['red']);
});
it('keeps exclusions while listing the choices on that axis', () => {
  const result = resolve([
    { ...first, availableOptions: 'conditions', excludeConditions: ['used'] },
  ]);
  expect(result?.query[0].conditions).not.toContain('used');
  expect(result?.query[0].conditions).toHaveLength(2);
});
it.each([
  'new',
  'used',
])('lists the remaining domain even if the previously selected condition was used, excluding %s', (excluded) => {
  const result = resolve(
    [
      {
        ...first,
        availableOptions: 'conditions',
        excludeConditions: [excluded],
      },
    ],
    { ...prev, targets: [{ ...item, conditions: ['used'] }] }
  );
  expect(result?.query[0].conditions).toHaveLength(2);
  expect(result?.query[0].conditions).not.toContain(excluded);
});
