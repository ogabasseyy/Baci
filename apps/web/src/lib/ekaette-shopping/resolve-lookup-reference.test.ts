import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import {
  focusLookup,
  resolveLookupReference,
} from './resolve-lookup-reference';

const phone = { model: 'pixel 8', storage: [], colors: [], conditions: [] };
const other = { ...phone, model: 'iphone 12' };
const prior: ShoppingState = {
  version: 1,
  targets: [other, phone],
  budget: null,
  suggestion: { index: 1, gb: 128 },
};
const target = { ...phone, reference: 1 };
const plan: ShoppingPlan = {
  intent: 'lookup',
  priority: 'stock',
  targets: [target],
  budget: null,
};

it('uses the recommended index when the pair has no explicit focus', () => {
  expect(resolveLookupReference(plan, prior)).toEqual({
    index: 1,
    suggested: { ...phone, storage: [128] },
  });
});
it('requires the current focus, matching model and a single lookup target', () => {
  expect(
    resolveLookupReference(plan, { ...prior, focusedIndex: 0 })
  ).toBeUndefined();
  expect(
    resolveLookupReference(
      { ...plan, targets: [{ ...other, reference: 1 }] },
      prior
    )
  ).toBeUndefined();
  expect(
    resolveLookupReference({ ...plan, targets: [phone] }, prior)
  ).toBeUndefined();
  expect(
    resolveLookupReference({ ...plan, targets: [target, other] }, prior)
  ).toBeUndefined();
  expect(
    resolveLookupReference({ ...plan, intent: 'compare' }, prior)
  ).toBeUndefined();
});

const text = 'Do you have the one you recommended in blue?';
const change = {
  ...target,
  colors: ['blue'],
  optionEvidence: { colors: 'the one you recommended in blue' },
};
const echoed: ShoppingPlan = { ...plan, targets: [other, change] };
it('treats an empty peer in either position as context for one grounded change', () => {
  for (const targets of [
    [other, change],
    [change, other],
  ]) {
    expect(focusLookup({ ...echoed, targets }, prior, text)).toEqual({
      ...plan,
      targets: [change],
    });
  }
});
it('preserves genuine comparisons, other preferences, and unresolved references', () => {
  const plans: ShoppingPlan[] = [
    { ...echoed, intent: 'compare' },
    { ...echoed, targets: [{ ...other, reference: 0 }, change] },
    { ...echoed, targets: [{ ...other, storage: [128] }, change] },
    { ...echoed, targets: [{ ...other, model: 'pixel 7' }, change] },
    {
      ...echoed,
      targets: [
        {
          ...other,
          budget: { amount: 500000, currency: 'NGN', exclusive: true },
        },
        change,
      ],
    },
    { ...echoed, targets: [other, { ...change, reference: 0 }] },
    { ...echoed, targets: [other, { ...change, colors: ['green'] }] },
    { ...echoed, targets: [other, target] },
  ];
  for (const item of plans) expect(focusLookup(item, prior, text)).toBe(item);
  expect(focusLookup(echoed, prior, 'Compare them in blue.')).toBe(echoed);
});

it.each([
  'Do you have both in blue?',
  'Do you have them in blue?',
])('preserves a plural lookup for %s', (latest) => {
  const proposal = {
    ...echoed,
    targets: [other, { ...change, optionEvidence: { colors: latest } }],
  };
  expect(focusLookup(proposal, prior, latest)).toBe(proposal);
});
it('retains a peer with a separate question', () => {
  expect(focusLookup(echoed, prior, `${text} How much is the other one?`)).toBe(
    echoed
  );
});
