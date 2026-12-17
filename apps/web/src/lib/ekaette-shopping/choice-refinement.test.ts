import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';

const phone = {
  model: 'iphone 15',
  colors: [],
  storage: [],
  conditions: ['used' as const],
};
const prior: ShoppingState = {
  version: 1,
  targets: [phone],
  suggestion: { index: 0, gb: 256, condition: 'used' },
  budget: { amount: 600000, currency: 'NGN', exclusive: false },
};
const plan: ShoppingPlan = {
  intent: 'recommend',
  priority: 'price',
  targets: [{ ...phone, reference: 0 }],
  budget: { amount: 500000, exclusive: false, currency: 'NGN' },
};

function refine(
  latest: string,
  quote: string,
  color: string,
  storage: number[],
  saved = prior
) {
  return groundPhoneShoppingPlan({
    latest,
    prior: saved,
    plan: {
      ...plan,
      intent: 'lookup',
      priority: 'stock',
      budget: null,
      targets: [
        {
          ...phone,
          reference: 0,
          colors: [color],
          storage,
          optionEvidence: { colors: quote },
        },
      ],
    },
  });
}
it('applies a supported new finish to the exact recommended tier', () => {
  const result = refine(
    'Do you have that exact storage in purple?',
    'that exact storage in purple',
    'purple',
    [256]
  );
  expect(result?.targets[0]).toMatchObject({
    storage: [256],
    colors: ['purple'],
    conditions: ['used'],
  });
});
it('can use a different finish and storage on another active phone', () => {
  const result = refine(
    'Can I get that capacity in green?',
    'that capacity in green',
    'green',
    [128],
    { ...prior, suggestion: { index: 0, gb: 128 } }
  );
  expect(result?.targets[0]).toMatchObject({
    storage: [128],
    colors: ['green'],
  });
});
it('does not adopt fabricated tiers, incidental finishes or drift from selected hardware', () => {
  const result = refine(
    'My previous phone was purple. Is this one available?',
    'My previous phone was purple',
    'purple',
    [512]
  );
  expect(result?.targets[0]).toMatchObject({ storage: [], colors: [] });
  const selected = { ...prior, targets: [{ ...phone, storage: [128] }] };
  expect(
    refine('What about blue?', 'What about blue', 'blue', [256], selected)
      ?.targets[0].storage
  ).toEqual([128]);
});

it('grounds a quoted refinement on the recommendation without depending on a question template', () => {
  const text = 'Same capacity but in green please.';
  expect(refine(text, text, 'green', [256])?.targets[0]).toMatchObject({
    storage: [256],
    colors: ['green'],
  });
});
it('resolves a recommendation in a pair through the verified target index', () => {
  const saved: ShoppingState = {
    ...prior,
    targets: [phone, { ...phone, model: 'pixel 8' }],
    focusedIndex: 0,
  };
  expect(
    refine(
      'Do you have the one you recommended in blue?',
      'the one you recommended in blue',
      'blue',
      [256],
      saved
    )?.targets[0]
  ).toMatchObject({ model: 'iphone 15', storage: [256], colors: ['blue'] });
});
it.each([
  'should I buy if my old phone has 128 GB and it is full',
  'would you buy for my photos that take up 256 GB',
  'is better for taking pictures in black and white',
])('keeps context out of shared filters %s', (phrase) => {
  const pair = [12, 13].map((id) => ({
    ...phone,
    model: `iphone ${id}`,
    conditions: [],
  }));
  expect(
    groundPhoneShoppingPlan({
      latest: `Which iPhone ${phrase}, the 12 or the 13?`,
      semanticPlan: true,
      plan: { ...plan, targets: pair, budget: null },
    })?.targets
  ).toMatchObject(pair);
});
it('cannot explain a missing listing', () => {
  expect(
    groundPhoneShoppingPlan({
      latest: 'Why that one?',
      prior,
      semanticPlan: true,
      plan: {
        ...plan,
        budget: prior.budget,
        buyingGoal: { use: 'everyday', preferredGB: 256, explain: true },
      },
    })
  ).toBeFalsy();
});
it('grounds separate affirmations inside broad evidence', () => {
  const latest = "I don't want used. I need 256 GB.";
  expect(
    groundPhoneShoppingPlan({
      latest,
      prior: {
        ...prior,
        targets: [{ ...phone, conditions: [], storage: [128] }],
      },
      plan: {
        ...plan,
        intent: 'lookup',
        budget: null,
        targets: [
          {
            ...phone,
            reference: 0,
            storage: [256],
            conditions: ['new', 'open_box'],
            optionEvidence: { storage: latest, conditions: latest },
          },
        ],
      },
    })?.targets[0].storage
  ).toEqual([256]);
});
it.each([
  "I don't want used. 256 GB only.",
  'Actually, I prefer 256 GB.',
  'I prefer blue and I need 256 GB.',
  'Do you have it in ultramarine, brand new?',
  'Can I get that exact storage in blue? How much?',
])('reconciles options across clauses for %s', (latest) => {
  const custom = latest.includes('ultramarine');
  const blue = latest.includes('blue');
  const colors = custom ? ['ultramarine'] : blue ? ['blue'] : [];
  const result = groundPhoneShoppingPlan({
    latest,
    prior: { ...prior, targets: [{ ...phone, conditions: [], storage: [] }] },
    plan: {
      ...plan,
      intent: 'lookup',
      budget: null,
      targets: [
        {
          ...phone,
          reference: 0,
          storage: latest.includes('256') ? [256] : [],
          colors,
          conditions: custom
            ? ['new']
            : latest.includes('used')
              ? ['new', 'open_box']
              : [],
          optionEvidence: {
            storage: latest.includes('Actually') ? 'I prefer 256 GB' : latest,
            conditions: latest,
            colors: blue && latest.startsWith('I') ? 'I prefer blue' : latest,
          },
        },
      ],
    },
  });
  expect(result?.targets[0]).toMatchObject({
    storage: [256],
    colors,
    ...(custom ? { conditions: ['new'] } : {}),
  });
});
it.each([
  [
    'Do you have it in blue? How much for a brand new one?',
    { conditions: ['new'] },
  ],
  ['Do you have it in blue, and what storage is available?', { storage: [] }],
  ['I prefer blue and need 256 GB.', { colors: ['blue'] }],
  ['I prefer 256 GB instead of 128 GB.', { storage: [256] }],
] as const)('keeps affirmative options in %s', (latest, expected) => {
  const result = groundPhoneShoppingPlan({
    latest,
    prior: {
      ...prior,
      targets: [{ ...phone, conditions: [], colors: ['black'] }],
    },
    plan: {
      ...plan,
      intent: 'lookup',
      budget: null,
      targets: [
        {
          ...phone,
          reference: 0,
          conditions: latest.includes('new') ? ['new'] : [],
          storage: latest.includes('128') ? [128, 256] : [],
          colors: ['blue'],
          optionEvidence: {
            conditions: 'How much for a brand new one?',
            colors: latest.startsWith('I') ? 'I prefer blue' : latest,
            storage: 'I prefer 256 GB',
          },
        },
      ],
    },
  });
  expect(result?.targets[0]).toMatchObject(expected);
});
it.each([
  'Actually I want 256 GB.',
  'Do you have it in blue? I want brand new.',
  'I prefer blue for the second one.',
])('uses affirmative evidence for %s', (latest) => {
  const ordinal = latest.includes('second');
  const result = groundPhoneShoppingPlan({
    latest,
    prior: {
      ...prior,
      targets: [
        ...(ordinal ? [{ ...phone, model: 'pixel 8' }] : []),
        { ...phone, conditions: [], colors: ['white'] },
      ],
      suggestion: { index: ordinal ? 1 : 0, gb: 256, condition: 'used' },
    },
    plan: {
      ...plan,
      intent: 'lookup',
      budget: null,
      targets: [
        {
          ...phone,
          reference: ordinal ? 1 : 0,
          conditions: ['new'],
          storage: [256],
          colors: ['blue'],
          optionEvidence: {
            conditions: latest,
            colors: latest,
            storage: 'I want 256 GB',
          },
        },
      ],
    },
  });
  expect(result?.targets[0]).toMatchObject(
    ordinal
      ? { colors: ['blue'] }
      : latest.includes('new')
        ? { conditions: ['new'] }
        : { storage: [256] }
  );
});
