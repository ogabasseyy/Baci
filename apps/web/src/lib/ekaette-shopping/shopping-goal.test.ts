import { expect, it } from 'vitest';
import { shoppingGoal } from './shopping-goal';

const phone = {
  model: 'iphone 15',
  colors: ['blue'],
  storage: [128],
  conditions: [],
};
const plan = {
  intent: 'lookup' as const,
  priority: null,
  budget: null,
  targets: [{ ...phone, reference: 0 }],
};
it('keeps a suggested storage size subordinate to a feature-based decision', () => {
  const recommendation = {
    ...plan,
    intent: 'recommend' as const,
    modelPreference: 0 as const,
    targets: [phone, { ...phone, model: 'iphone 14' }],
    buyingGoal: { use: 'photo_library' as const, preferredGB: 512 },
  };
  expect(
    shoppingGoal({ ...recommendation, priority: 'camera' }).goal?.preferredGB
  ).toBeNull();
  expect(
    shoppingGoal({ ...recommendation, priority: 'storage' }).goal?.preferredGB
  ).toBe(512);
});
