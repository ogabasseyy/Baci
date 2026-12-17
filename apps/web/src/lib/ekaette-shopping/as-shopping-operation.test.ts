import { expect, it } from 'vitest';
import { asShoppingOperation } from './as-shopping-operation';
import { resolveShoppingAction } from './resolve-shopping-action';
import { proposedActionSchema } from './shopping-action-schema';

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
  'recommend',
  'compare',
])('requires an addressable choice before accepting %s', (intent) => {
  expect(
    proposedActionSchema.safeParse({ ...lookup, intent, targets: [] }).success
  ).toBe(false);
});
it('only optimizes an unchanged, identified read', () => {
  const result = asShoppingOperation(
    proposedActionSchema.parse(lookup),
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
