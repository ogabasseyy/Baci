import { expect, it } from 'vitest';
import { projectShoppingPlanTarget } from './project-shopping-plan-target';

it('keeps requirements and the new reference without leaking saved comparison metadata', () => {
  const fields = {
    model: 'iphone 15',
    storage: [128],
    colors: ['blue'],
    conditions: ['used' as const],
    unverifiedRequirements: true as const,
    budget: { currency: 'NGN', amount: 400000, exclusive: true },
  };
  expect(
    projectShoppingPlanTarget(
      {
        ...fields,
        originalBudgetExclusive: false,
        reference: 0,
      },
      1
    )
  ).toStrictEqual({ ...fields, reference: 1 });
});
