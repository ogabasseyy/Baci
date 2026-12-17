import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { resolveLookupReference } from './resolve-lookup-reference';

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
