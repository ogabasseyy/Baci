import { expect, it } from 'vitest';
import { rememberCheckedChoice } from './remember-checked-choice';
import { resolveShoppingAction } from './resolve-shopping-action';

it('rejoins a comparison only when the checked listing is the one that was saved', () => {
  const target = {
    model: 'iphone 15',
    colors: [],
    storage: [],
    conditions: [],
  };
  const prior = {
    version: 1 as const,
    targets: [target, { ...target, model: 'iphone 11' }],
    productIds: ['first', 'second'],
    budget: null,
  };
  const resolved = resolveShoppingAction(
    {
      intent: 'lookup',
      targets: [{ ...target, anchor: 'saved', reference: 0 }],
      priority: 'price',
      budget: null,
    },
    'How much?',
    'NGN',
    prior
  );
  if (!resolved) throw Error('expected a lookup');
  const next = { ...prior, targets: [target], productIds: ['third'] };
  expect(rememberCheckedChoice(prior, resolved, next)).toBe(next);
  expect(
    rememberCheckedChoice(prior, resolved, { ...next, productIds: ['first'] })
  ).toMatchObject({ ...prior, focusedIndex: 0 });
});
