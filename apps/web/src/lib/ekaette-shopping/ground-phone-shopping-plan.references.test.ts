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
