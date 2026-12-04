import { expect, it } from 'vitest';
import { shoppingStateSchema } from './ekaette-shopping-state';

const id = '550e8400-e29b-41d4-a716-446655440000';
const state = {
  version: 1,
  targets: [
    {
      model: 'iPhone 15',
      storage: [128],
      colors: [],
      conditions: [],
      unverifiedRequirements: true,
    },
  ],
  budget: null,
  productIds: [id, id],
};

it('carries reference IDs and preferences within the state limits', () => {
  expect(shoppingStateSchema.parse(state)).toEqual(state);
});

it.each([
  { version: 2 },
  { productIds: [id, id, id] },
  { productIds: ['iphone-15'] },
  { targets: [{ ...state.targets[0], stock: 5 }] },
  { targets: [{ ...state.targets[0], unverifiedRequirements: 'unlocked' }] },
  { price: 500000 },
])('rejects unsupported or invalid state %j', (override) => {
  expect(shoppingStateSchema.safeParse({ ...state, ...override }).success).toBe(
    false
  );
});
