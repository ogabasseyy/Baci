import { expect, it } from 'vitest';
import { verifiesFamilySuffix } from './verifies-family-suffix';

it('identifies the abbreviated comparison boundary', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 11', 'iphone 12'],
      'iphone 11 in black and 12 in white'
    )
  ).toBe('iphone 11 in black and iphone 12 in white');
});
it.each([
  ['pixel 12', ' and 12'],
  ['iphone 12 pro', ' and 12'],
  ['iphone 12', ' for 12 months'],
  ['iphone 12', ' and 120k'],
  ['iphone 12', ' and 13'],
  ['iphone 12', ' and 12 Pro for photos'],
  ['iphone 12', ' for ₦12'],
])('rejects unrelated suffixes for %s %s', (second, tail) => {
  expect(
    verifiesFamilySuffix(['iphone 11', second], `iphone 11${tail}`)
  ).toBeFalsy();
});
it('scopes a requirement to the abbreviated operand during compilation', async () => {
  const { compileShoppingIntent } = await import('./compile-shopping-intent');
  const result = compileShoppingIntent(
    {
      intent: 'recommend',
      priority: 'storage',
      budget: null,
      buyingGoal: { use: 'photo_library', preferredGB: 256 },
      targets: ['iphone 11', 'iphone 12'].map((model, index) => ({
        model,
        conditions: [],
        colors: [],
        storage: [],
        ...(index ? { unverifiedRequirements: true as const } : {}),
      })),
    },
    'NGN',
    undefined,
    'Pick between iPhone 11 and 12 unlocked for photos'
  );
  expect(result?.state.targets.map((t) => !!t.unverifiedRequirements)).toEqual([
    false,
    true,
  ]);
});
