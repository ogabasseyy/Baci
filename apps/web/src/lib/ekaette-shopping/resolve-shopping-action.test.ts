import { expect, it } from 'vitest';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { resolveShoppingAction } from './resolve-shopping-action';

const phone = { model: 'iphone 12', conditions: [], colors: [], storage: [] };
const prior: ShoppingState = {
  version: 1,
  targets: [phone, { ...phone, model: 'iphone 13' }],
  budget: null,
  suggestion: { index: 0, gb: 256, condition: 'used' },
  focusedIndex: 1,
};
const lookup = { intent: 'lookup', priority: 'stock', budget: null };
const ref = { ...phone, anchor: 'recommendation', reference: 0 };
const run = (text: string, changes: object, saved = prior) =>
  resolveShoppingAction(
    { ...lookup, targets: [{ ...ref, ...changes }] },
    text,
    'NGN',
    saved
  );
it('uses the suggested tier once and persists only explicit edits', () => {
  const result = run('Do you have that exact storage in blue?', {
    colors: ['blue'],
    reuse: ['storage'],
  });
  expect(result?.query[0]).toMatchObject({
    colors: ['blue'],
    storage: [256],
    conditions: [],
  });
  expect(result?.saved[0]).toMatchObject({
    colors: ['blue'],
    storage: [],
    conditions: [],
  });
});
it('rejects contradictory identity even with a plausible focus', () => {
  expect(
    run('the one you recommended', { model: 'iphone 13', reference: 1 })
  ).toBeNull();
});
it.each([
  'I don’t want used. Blue only please.',
  'Blue please, unworn or open box.',
  'I said blue. No pre-owned ones.',
])('applies positive and excluded values together for %s', (text) => {
  const saved = {
    ...prior,
    targets: [{ ...phone, colors: ['red'] }, prior.targets[1]],
  };
  expect(
    run(text, { colors: ['blue'], excludeConditions: ['used'] }, saved)
      ?.saved[0]
  ).toMatchObject({ colors: ['blue'], conditions: ['new', 'open_box'] });
});
it('preserves every alternative even across sentences', () => {
  expect(
    run(
      'I prefer blue, but green would be fine. I prefer new. Open box would be fine.',
      { colors: ['blue', 'green'], conditions: ['new', 'open_box'] }
    )?.saved[0]
  ).toMatchObject({
    colors: ['blue', 'green'],
    conditions: ['new', 'open_box'],
  });
});
it('applies all shared filters without reconstructing a sentence', () => {
  const result = resolveShoppingAction(
    {
      ...lookup,
      intent: 'recommend',
      targets: prior.targets.map((t) => ({
        ...t,
        anchor: 'named',
        conditions: ['new'],
        storage: [256],
      })),
    },
    'Which iPhone should I buy brand new if I need 256 GB, the 12 or the 13?',
    'NGN'
  );
  expect(result?.query.map((t) => [t.storage, t.conditions])).toEqual([
    [[256], ['new']],
    [[256], ['new']],
  ]);
});
it('does not invent choices from colour idioms, old equipment or accessory context', () => {
  const result = run(
    'Any red flags for shooting black and white? My old phone has 128GB.',
    {}
  );
  expect(result?.query).toEqual([phone]);
});
it('rejects fabricated models, unsupported storage, unmentioned finishes and currency mismatches', () => {
  expect(run('Show me that one', { storage: [512] })).toBeNull();
  expect(run('Show me that one', { colors: ['blue'] })).toBeNull();
  expect(run('Show me that one', { model: 'iphone 15' })).toBeNull();
  expect(
    resolveShoppingAction(
      {
        ...lookup,
        targets: [ref],
        budget: { amount: 500000, currency: 'USD', exclusive: false },
      },
      '$500k',
      'NGN',
      prior
    )
  ).toBeNull();
});
