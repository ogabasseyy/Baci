import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { resolveProposedModels } from './resolve-proposed-models';

it('strips first-turn positional hints only for independently identified models', () => {
  const plan: ShoppingPlan = {
    intent: 'recommend',
    priority: 'display',
    budget: null,
    targets: [
      {
        model: 'iPhone 15',
        reference: 0,
        conditions: [],
        storage: [],
        colors: [],
      },
    ],
  };
  const read = (text: string, first: boolean) =>
    resolveProposedModels(plan, text, true, first).plan.targets[0].reference;
  expect(read('iPhone 15', true)).toBeUndefined();
  expect(read('iPhone 15', false)).toBe(0);
  expect(read('iPhone 16', true)).toBe(0);
  expect(read('That one', true)).toBe(0);
});
