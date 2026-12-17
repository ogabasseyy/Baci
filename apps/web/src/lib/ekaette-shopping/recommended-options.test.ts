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
  ['I prefer blue and my budget is ₦500k.', { colors: ['blue'] }],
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
it.each([
  [
    'What about 128 GB in blue?',
    'Samsung Galaxy S24',
    { colors: ['blue'], storage: [128] },
  ],
  [
    'Can I get it in blue, but only if it’s brand new?',
    phone.model,
    { conditions: ['new'] },
  ],
  [
    'Can I get that one you recommended in blue?',
    phone.model,
    { colors: ['blue'] },
  ],
  ['I prefer blue for this one please.', phone.model, { colors: ['blue'] }],
] as const)('grounds a verified reference %s', (latest, model, expected) => {
  const saved = {
    ...phone,
    model: model === phone.model ? model : 'galaxy s24',
    storage: [],
    colors: ['black'],
  };
  const result = groundPhoneShoppingPlan({
    latest,
    prior: {
      ...prior,
      targets: [saved],
      suggestion: { index: 0, gb: 256, condition: 'used' },
    },
    plan: {
      intent: 'lookup',
      budget: null,
      priority: 'stock',
      targets: [
        {
          ...saved,
          model,
          reference: 0,
          storage: latest.includes('128') ? [128] : [],
          conditions: latest.includes('new') ? ['new'] : [],
          colors: ['blue'],
          optionEvidence: latest.includes('recommended')
            ? undefined
            : { conditions: latest, colors: latest },
        },
      ],
    },
  });
  expect(result?.targets[0]).toMatchObject(expected);
});
it('uses suggestion filters only for the current lookup', async () => {
  const { compileShoppingIntent } = await import('./compile-shopping-intent');
  const latest = 'Do you have the one you recommended in blue?';
  const saved: ShoppingState = {
    ...prior,
    targets: [{ ...phone, storage: [] }],
    suggestion: { index: 0, gb: 256, condition: 'used' },
  };
  const plan = groundPhoneShoppingPlan({
    latest,
    prior: saved,
    plan: {
      intent: 'lookup',
      budget: null,
      priority: 'stock',
      targets: [
        {
          ...phone,
          storage: [],
          colors: ['blue'],
          reference: 0,
          optionEvidence: { colors: latest },
        },
      ],
    },
  });
  const intent = plan && compileShoppingIntent(plan, 'NGN', saved, latest);
  expect(intent?.selectionFor(phone.model, 0)).toMatchObject({
    storage: [256],
    conditions: ['used'],
  });
  expect(intent?.state.targets[0]).toMatchObject({
    storage: [],
    conditions: [],
    colors: ['blue'],
  });
});
it.each([
  ['Do you have it in blue? Is brand new available?', ['new']],
  ['Do you have it in blue? What conditions are available?', []],
  ['I prefer brand new instead of used.', ['new']],
] as const)('does not replace a condition change with a suggested condition in %s', (latest, conditions) => {
  const result = groundPhoneShoppingPlan({
    latest,
    prior: { ...prior, suggestion: { index: 0, gb: 128, condition: 'used' } },
    plan: {
      intent: 'lookup',
      budget: null,
      priority: 'stock',
      targets: [
        {
          ...phone,
          reference: 0,
          conditions: latest.includes('instead')
            ? ['used', 'new']
            : latest.includes('brand')
              ? ['new']
              : [],
          optionEvidence: {
            conditions: latest.includes('instead')
              ? 'I prefer brand new'
              : latest,
          },
        },
      ],
    },
  });
  expect(result?.targets[0].conditions).toEqual(conditions);
});
