import { expect, it } from 'vitest';
import { compileShoppingIntent } from './compile-shopping-intent';

it.each([
  128, 256,
])('keeps a camera comparison independent of guessed storage %i', (preferredGB) => {
  for (const modelPreference of [0, 1] as const) {
    const models = ['iPhone 13', 'iPhone 12'];
    if (modelPreference) models.reverse();
    const compiled = compileShoppingIntent(
      {
        intent: 'recommend',
        priority: 'camera',
        modelPreference,
        practicalAdvice: 'Test indoor photos.',
        buyingGoal: { use: 'photo_library', preferredGB },
        budget: null,
        targets: models.map((model) => ({
          model,
          storage: [],
          conditions: [],
          colors: [],
        })),
      },
      'NGN'
    );
    expect(compiled?.buyingGoal?.preferredGB).toBeNull();
    expect(compiled?.targets[modelPreference]).toBe('iphone 13');
  }
});
it('retains a workload that really depends on storage and a hard storage requirement', () => {
  const compiled = compileShoppingIntent(
    {
      intent: 'recommend',
      priority: 'performance',
      modelPreference: 1,
      buyingGoal: { use: 'large_files', preferredGB: 256 },
      budget: null,
      targets: ['iPhone 12', 'iPhone 13'].map((model) => ({
        model,
        storage: [512],
        conditions: [],
        colors: [],
      })),
    },
    'NGN'
  );
  expect(compiled?.buyingGoal?.preferredGB).toBe(256);
  expect(compiled?.state.targets[0].storage).toEqual([512]);
});
