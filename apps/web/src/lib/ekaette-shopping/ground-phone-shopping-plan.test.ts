import { expect, it } from 'vitest';
import { resolvePhoneIntent } from '@/app/api/chat/ogabassey-phone-intent';
import {
  type ShoppingPlan,
  shoppingPlanSchema,
} from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';

const phone = { model: 'iPhone 15', storage: [], colors: [], conditions: [] };
const galaxy = { ...phone, model: 'Galaxy S24' };
const prior: ShoppingState = {
  version: 1,
  targets: [
    { ...phone, model: 'iphone 15' },
    { ...galaxy, model: 'galaxy s24' },
  ],
  budget: null,
};
const lookup: ShoppingPlan = {
  intent: 'lookup',
  targets: [phone],
  priority: 'price',
  budget: null,
};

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

it('keeps an exact configuration for clients that send only the transcript', () => {
  const latest = 'How much is it?';
  const historyIntent = resolvePhoneIntent([
    { role: 'user', content: 'Show me a used 256GB iPhone 15' },
    { role: 'assistant', content: 'Here are the options.' },
    { role: 'user', content: latest },
  ]);
  expect(historyIntent?.targets).toEqual(['iphone 15']);
  expect(
    groundPhoneShoppingPlan({
      latest,
      plan: lookup,
      historyIntent: historyIntent ?? undefined,
    })?.targets[0]
  ).toMatchObject({ storage: [256], conditions: ['used'] });
});

it('rejects a comparison with only one explicit phone', () => {
  expect(
    groundPhoneShoppingPlan({
      latest: 'Show me iPhone 15',
      plan: { ...lookup, intent: 'compare' },
    })
  ).toBeNull();
});

it('retains the selected phone when the other comparison operand is named', () => {
  const result = groundPhoneShoppingPlan({
    latest: 'Compare it with Galaxy S24',
    plan: {
      ...lookup,
      intent: 'compare',
      targets: [{ ...phone, reference: 0 }, galaxy],
    },
    prior: { ...prior, targets: [{ ...prior.targets[0], storage: [128] }] },
  });
  expect(result?.targets).toMatchObject([
    { model: 'iPhone 15', storage: [128] },
    { model: 'Galaxy S24', storage: [] },
  ]);
});

it('defers a comparison asking for more than one specs topic', () => {
  expect(
    groundPhoneShoppingPlan({
      latest: 'Compare the camera and battery of iPhone 15 and Galaxy S24',
      plan: {
        ...lookup,
        intent: 'compare',
        priority: 'camera',
        targets: [phone, galaxy],
      },
    })
  ).toBeNull();
});

it('keeps mixed ordinal and named changes on their own phones', () => {
  const prior = {
    version: 1 as const,
    targets: [
      { ...phone, model: 'iphone 15' },
      { ...galaxy, model: 'galaxy s24' },
    ],
    budget: null,
  };
  const result = groundPhoneShoppingPlan({
    latest: 'Compare them: make the first one 256GB and Galaxy S24 black',
    plan: { ...lookup, intent: 'compare', targets: [phone, galaxy] },
    prior,
  });
  expect(
    result?.targets.map(({ storage, colors }) => [storage, colors])
  ).toEqual([
    [[256], []],
    [[], ['black']],
  ]);
});

it.each([
  [
    'Compare both the used iPhone 15 and the new Galaxy S24',
    [['used'], ['new']],
  ],
  ['Compare iPhone 15 and Galaxy S24. Both must be used', [['used'], ['used']]],
])('grounds conditions for each catalog choice in %s', (latest, conditions) => {
  const result = groundPhoneShoppingPlan({
    latest,
    plan: { ...lookup, intent: 'compare', targets: [phone, galaxy] },
  });
  expect(result?.targets.map((target) => target.conditions)).toEqual(
    conditions
  );
});

it('overlays requested storage and condition while discarding unsupported colors', () => {
  const grounded = groundPhoneShoppingPlan({
    latest: 'Show me a used 256GB iPhone 15',
    plan: {
      ...lookup,
      targets: [{ ...phone, storage: [128], colors: ['blue'] }],
    },
  });
  expect(grounded?.targets[0]).toMatchObject({
    storage: [256],
    colors: [],
    conditions: ['used'],
  });
});

it('keeps verbatim finishes outside the dictionary on the correct phone', () => {
  const grounded = groundPhoneShoppingPlan({
    latest: 'Compare iPhone 16 in ultramarine and Galaxy S24 in blue',
    plan: {
      ...lookup,
      intent: 'compare',
      targets: [
        { ...phone, model: 'iPhone 16', colors: ['ultramarine'] },
        { ...galaxy, colors: ['ultramarine', 'blue'] },
      ],
    },
  });
  expect(grounded?.targets.map(({ colors }) => colors)).toEqual([
    ['ultramarine'],
    ['blue'],
  ]);
});

it('does not offer a partial match to a full finish name', () => {
  const grounded = groundPhoneShoppingPlan({
    latest: 'Show me iPhone 15 in Ice Blue',
    plan: { ...lookup, targets: [{ ...phone, colors: ['ice blue'] }] },
  });
  expect(grounded?.targets[0].colors).toEqual(['ice blue']);
});

it('keeps a named configuration change scoped to the ordinal when both phones share a model', () => {
  const selected = {
    ...prior,
    targets: [
      { ...prior.targets[0], conditions: ['new' as const] },
      { ...prior.targets[0], conditions: ['used' as const] },
    ],
  };
  const result = groundPhoneShoppingPlan({
    latest: 'Compare them; make the first iPhone 15 black',
    plan: { ...lookup, intent: 'compare', targets: [phone, phone] },
    prior: selected,
  });
  expect(result?.targets).toMatchObject([
    { colors: ['black'], conditions: ['new'] },
    { colors: [], conditions: ['used'] },
  ]);
});

it('rejects an invented phone and an incorrect ordinal reference', () => {
  for (const targets of [
    [{ ...phone, model: 'iPhone 16' }],
    [{ ...phone, reference: 0 }],
  ]) {
    expect(
      groundPhoneShoppingPlan({
        latest: 'How much is the second one?',
        prior,
        plan: { ...lookup, targets },
      })
    ).toBeNull();
  }
});

it('preserves options for the referenced phone and clears an explicitly relaxed axis', () => {
  const previous = {
    ...prior,
    targets: [
      prior.targets[0],
      { ...prior.targets[1], storage: [256], colors: ['black'] },
    ],
  };
  const grounded = groundPhoneShoppingPlan({
    latest: 'For the second one, any color is fine',
    prior: previous,
    plan: {
      ...lookup,
      targets: [{ ...galaxy, reference: 1, colors: ['blue'] }],
    },
  });
  expect(grounded?.targets[0]).toMatchObject({ storage: [256], colors: [] });
});

it('leaves an ambiguous singular reference for clarification after a comparison', () => {
  expect(
    groundPhoneShoppingPlan({
      latest: 'How much is it?',
      prior,
      plan: lookup,
    })
  ).toBeNull();
});

it('limits a new color to the specified phone in a continuing comparison', () => {
  const previous = {
    ...prior,
    targets: [
      { ...prior.targets[0], storage: [128] },
      { ...prior.targets[1], storage: [256], colors: ['blue'] },
    ],
  };
  const grounded = groundPhoneShoppingPlan({
    latest: 'Compare them, but keep the first one in black',
    prior: previous,
    plan: { ...lookup, intent: 'compare', targets: [phone, galaxy] },
  });
  expect(grounded?.targets).toMatchObject([
    { storage: [128], colors: ['black'] },
    { storage: [256], colors: ['blue'] },
  ]);
});

it.each([
  ['Which has the better battery?', 'battery'],
  ['Which has the better screen?', 'display'],
  ['Which supports a microSD card?', 'expandable_storage'],
])('grounds the requested feature in %s', (latest, priority) => {
  const grounded = groundPhoneShoppingPlan({
    latest,
    prior,
    plan: {
      ...lookup,
      intent: 'recommend',
      priority: 'camera',
      targets: [phone, galaxy],
    },
  });
  expect(grounded?.priority).toBe(priority);
});

it.each([
  [[phone, galaxy], true],
  [[galaxy, phone], false],
  [[phone, { ...galaxy, model: 'Galaxy S24 Ultra' }], false],
] as const)('validates a mixed named and referenced comparison: %j', (targets, allowed) => {
  const grounded = groundPhoneShoppingPlan({
    latest: 'Compare them, but keep iPhone 15 under ₦500,000',
    prior,
    plan: { ...lookup, intent: 'compare', targets: [...targets] },
  });
  expect(Boolean(grounded)).toBe(allowed);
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
