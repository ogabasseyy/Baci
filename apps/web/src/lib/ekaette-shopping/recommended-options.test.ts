import { expect, it } from 'vitest';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';

const phone = {
  model: 'iphone 16',
  storage: [128],
  colors: [],
  conditions: [],
};
const prior: ShoppingState = { version: 1, targets: [phone], budget: null };
it.each([
  [
    'Can I get that exact storage in brand new instead of used?',
    { conditions: ['new'] },
  ],
  ['I prefer blue, please check the price.', { colors: ['blue'] }],
  [
    'Can I get that capacity in brand new?',
    { conditions: ['new'], storage: [256] },
  ],
  [
    'Can I get that capacity in brand new only?',
    { conditions: ['new'], storage: [256] },
  ],
  [
    'Do you have that exact storage in blue?',
    { storage: [256], colors: ['blue'] },
  ],
  ['I want blue only.', { colors: ['blue'] }],
  ['I prefer blue if you have it.', { colors: ['blue'] }],
] as const)('grounds modifiers in %s', (latest, expected) => {
  const saved = { ...phone, storage: [128, 256], colors: ['black'] };
  const result = groundPhoneShoppingPlan({
    latest,
    prior: {
      ...prior,
      targets: [saved],
      suggestion: { index: 0, gb: 256, condition: 'used' },
    },
    plan: {
      intent: 'lookup',
      priority: 'stock',
      budget: null,
      targets: [
        {
          ...saved,
          reference: 0,
          conditions: 'conditions' in expected ? ['new'] : [],
          colors: 'colors' in expected ? ['blue'] : [],
          optionEvidence: { conditions: latest, colors: latest },
        },
      ],
    },
  });
  expect(result?.targets[0]).toMatchObject(expected);
});
