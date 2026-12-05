import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';

const phone = { model: 'iPhone 15', storage: [], colors: [], conditions: [] };
const lookup: ShoppingPlan = {
  intent: 'lookup',
  targets: [phone],
  priority: 'price',
  budget: null,
};

it('rejects a different target when a bare ordinal names a previous choice', () => {
  const galaxy = { ...phone, model: 'Galaxy S24' };
  const prior = {
    version: 1 as const,
    targets: [
      { ...phone, model: 'iphone 15', storage: [256] },
      { ...galaxy, model: 'galaxy s24', storage: [512] },
    ],
    budget: null,
  };
  const latest = 'How much is first?';
  expect(
    groundPhoneShoppingPlan({
      latest,
      prior,
      plan: { ...lookup, targets: [galaxy] },
    })
  ).toBeNull();
  expect(
    groundPhoneShoppingPlan({ latest, prior, plan: lookup })?.targets[0]
  ).toMatchObject({ model: 'iPhone 15', storage: [256] });
});

it('honors a preference expressed naturally without matching only the nearest word', () => {
  const latest =
    'I need enough room for school. 256 GB would suit me pretty well on the iPhone 15.';
  const grounded = groundPhoneShoppingPlan({
    latest,
    plan: {
      ...lookup,
      targets: [
        {
          ...phone,
          storage: [256],
          optionEvidence: { storage: '256 GB would suit me pretty well' },
        },
      ],
    },
  });
  expect(grounded?.targets[0].storage).toEqual([256]);
});

it('does not replace a direct selection with a quote about the shopper’s older phone', () => {
  const latest = 'My old phone had 64 GB. I want a 256 GB iPhone 15.';
  const grounded = groundPhoneShoppingPlan({
    latest,
    plan: {
      ...lookup,
      targets: [
        {
          ...phone,
          storage: [64],
          optionEvidence: { storage: 'My old phone had 64 GB' },
        },
      ],
    },
  });
  expect(grounded?.targets[0].storage).toEqual([256]);
});

it.each([
  ['Black Friday is coming. Is the iPhone 15 in stock?', { colors: ['black'] }],
  [
    'Does the iPhone 15 camera capture green birds well?',
    { colors: ['green'] },
  ],
  [
    'Is an iPhone 15 in stock for my new job?',
    { conditions: ['new' as const] },
  ],
  ['My old phone had 64GB. Do you have the iPhone 15?', { storage: [64] }],
  [
    'Do you have the iPhone 15? I worked on open box packaging.',
    { conditions: ['open_box' as const] },
  ],
])('does not turn incidental wording into a proposed catalog constraint in %s', (latest, proposed) => {
  const grounded = groundPhoneShoppingPlan({
    latest,
    plan: { ...lookup, targets: [{ ...phone, ...proposed }] },
  });
  expect(grounded?.targets[0]).toMatchObject({
    colors: [],
    storage: [],
    conditions: [],
  });
});
