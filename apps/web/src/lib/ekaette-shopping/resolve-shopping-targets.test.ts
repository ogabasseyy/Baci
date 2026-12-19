import { expect, it } from 'vitest';
import { actionSchema } from '@/schemas/ekaette-shopping-action';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { resolveShoppingTargets } from './resolve-shopping-targets';

const phone = { model: 'iphone 12', conditions: [], colors: [], storage: [] };
const prior: ShoppingState = {
  version: 1,
  targets: [phone, { ...phone, model: 'iphone 13' }],
  budget: null,
  suggestion: { index: 0, gb: 256, condition: 'used' },
  focusedIndex: 1,
};
function resolve(reference: number) {
  const action = actionSchema.parse({
    intent: 'lookup',
    priority: 'stock',
    budget: null,
    targets: [
      {
        ...phone,
        anchor: 'recommendation',
        reference,
        reuse: ['storage'],
        colors: ['blue'],
      },
    ],
  });
  return resolveShoppingTargets(
    action,
    'Do you have that exact storage in blue?',
    'NGN',
    prior,
    null
  );
}
it('uses a suggested capacity once and saves only the explicit change', () => {
  const result = resolve(0);
  expect(result?.query[0]).toMatchObject({ storage: [256], colors: ['blue'] });
  expect(result?.saved[0]).toMatchObject({ storage: [], colors: ['blue'] });
  expect(prior.targets[0].colors).toEqual([]);
});
it('rejects a suggestion reference pointing at a different product', () => {
  expect(resolve(1)).toBeNull();
});
