import { expect, it } from 'vitest';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { bindDiscovery } from './bind-discovery';

it('binds the displayed slot, skipping gaps while preserving the budget', () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const state: ShoppingState = {
    version: 1,
    targets: [],
    budget: { amount: 400000, currency: 'NGN', exclusive: true },
    displayed: [null, { model: 'iphone 15', productId: id }],
  };
  const plan = {
    intent: 'lookup' as const,
    targets: [
      {
        model: 'iphone 15',
        colors: [],
        conditions: [],
        storage: [],
        reference: 1,
      },
    ],
    budget: null,
    priority: null,
  };
  const bound = bindDiscovery(plan, state);
  const continuation = bindDiscovery(
    { ...plan, continuesDecision: true },
    {
      ...state,
      coaching: { priority: 'battery', requirements: { storage: [256] } },
    }
  );
  expect(continuation?.prior?.targets[0]?.storage).toEqual([256]);
  expect(bound?.prior?.productIds).toEqual([id]);
  expect(bound?.prior?.targets[0]?.storage).toEqual([]);
  expect(bound?.prior?.budget?.exclusive).toBe(true);
  expect(
    bindDiscovery(
      { ...plan, targets: [{ ...plan.targets[0], reference: 0 }] },
      state
    )
  ).toBeUndefined();
  expect(
    bindDiscovery(
      { ...plan, targets: [{ ...plan.targets[0], model: 'iphone 11' }] },
      state
    )
  ).toBeUndefined();
});
