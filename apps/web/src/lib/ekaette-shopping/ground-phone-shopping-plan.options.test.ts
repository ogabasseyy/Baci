import { expect, it } from 'vitest';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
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

it.each([
  'Compare iPhone 15 128GB in black and Galaxy S24 256GB in blue, both used',
  'Compare iPhone 15 128GB in black and Galaxy S24 256GB in blue. Each must be used.',
])('applies the shared condition without mixing individual colors or storage: %s', (latest) => {
  const galaxy = { ...phone, model: 'Galaxy S24' };
  const result = groundPhoneShoppingPlan({
    latest,
    plan: { ...lookup, intent: 'compare', targets: [phone, galaxy] },
  });
  expect(result?.targets).toMatchObject([
    { storage: [128], colors: ['black'], conditions: ['used'] },
    { storage: [256], colors: ['blue'], conditions: ['used'] },
  ]);
});

it('keeps supported choices, then flags a finish list the state cannot represent', () => {
  const result = groundPhoneShoppingPlan({
    latest:
      'iPhone 15 256GB, colors: black, white, silver, gold, blue, green, red',
    plan: lookup,
  });
  expect(shoppingPlanSchema.safeParse(result).success).toBe(true);
  expect(result?.targets[0]).toMatchObject({
    storage: [256],
    colors: [],
    unverifiedRequirements: true,
  });
});

it('deduplicates repeated capacities before checking the state bounds', () => {
  const result = groundPhoneShoppingPlan({
    latest: 'iPhone 15 in 128/128/128/128/256/256/512GB',
    plan: lookup,
  });
  expect(result?.targets[0]).toMatchObject({ storage: [128, 256, 512] });
  expect(result?.targets[0].unverifiedRequirements).toBeUndefined();
});

it.each([
  'My old phone had 64 GB. Is it available?',
  'My old phone was blue. Do you still have it?',
  'My colleague bought a used phone. How much is this one?',
])('does not turn incidental details into changes to the active phone: %s', (latest) => {
  const result = groundPhoneShoppingPlan({
    latest,
    prior: {
      version: 1,
      budget: null,
      targets: [
        {
          ...phone,
          model: 'iphone 15',
          storage: [128],
          colors: ['black'],
          conditions: ['new'],
        },
      ],
    },
    plan: {
      ...lookup,
      targets: [
        {
          ...phone,
          reference: 0,
          storage: [64],
          colors: ['blue'],
          conditions: ['used'],
        },
      ],
    },
  });
  expect(result?.targets[0]).toMatchObject({
    storage: [128],
    colors: ['black'],
    conditions: ['new'],
  });
});

it('checks a colour question and a separate storage preference on the active device together', () => {
  const result = groundPhoneShoppingPlan({
    latest: 'What about blue? I prefer 256 GB.',
    prior: {
      version: 1,
      budget: null,
      targets: [
        { ...phone, model: 'iphone 15', storage: [128], colors: ['black'] },
      ],
    },
    plan: {
      ...lookup,
      targets: [
        {
          ...phone,
          reference: 0,
          storage: [256],
          colors: ['blue'],
          optionEvidence: { storage: 'I prefer 256 GB' },
        },
      ],
    },
  });
  expect(result?.targets[0]).toMatchObject({
    storage: [256],
    colors: ['blue'],
  });
});
it('scopes colours to the two models in an abbreviated comparison', () => {
  const plan = {
    intent: 'recommend' as const,
    buyingGoal: { use: 'photo_library' as const, preferredGB: 256 },
    budget: null,
    priority: 'storage' as const,
    targets: ['iPhone 11', 'iPhone 12'].map((model, i) => ({
      model,
      colors: [i ? 'white' : 'black'],
      conditions: [],
      storage: [],
    })),
  };
  const result = groundPhoneShoppingPlan({
    latest: 'Pick between iPhone 11 in black and 12 in white for photos',
    plan,
  });
  expect(result?.targets.map((t) => t.colors)).toEqual([['black'], ['white']]);
});
