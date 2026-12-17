import { expect, it } from 'vitest';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileShoppingIntent } from './compile-shopping-intent';
import { groundPhoneShoppingPlan } from './ground-phone-shopping-plan';

const phone = {
  model: 'iphone 16',
  storage: [128],
  colors: [],
  conditions: [],
};
const prior: ShoppingState = { version: 1, targets: [phone], budget: null };
type Conditions = ShoppingPlan['targets'][number]['conditions'];
function check(latest: string, evidence: string, conditions: Conditions) {
  const plan = groundPhoneShoppingPlan({
    latest,
    prior,
    plan: {
      intent: 'lookup',
      priority: 'stock',
      budget: null,
      targets: [
        {
          ...phone,
          colors: ['ultramarine'],
          reference: 0,
          conditions,
          optionEvidence: {
            conditions: evidence,
            colors: 'I prefer ultramarine as the finish',
          },
        },
      ],
    },
  });
  return (
    plan &&
    compileShoppingIntent(plan, 'NGN', prior, latest)?.selectionFor(
      'iphone 16',
      0
    )
  );
}
it.each([
  ['I don’t want used', ['new', 'open_box']],
  ['I do not want open box', ['used', 'new']],
  ['I don’t want new', ['used', 'open_box']],
] as [
  string,
  Conditions,
][])('validates the full complement of a verified condition and keeps the finish for %s', (evidence, conditions) => {
  const item = check(
    `${evidence}. I prefer ultramarine as the finish. Do you have it?`,
    evidence,
    conditions
  );
  expect(item?.unverifiedRequirements).toBeFalsy();
  expect(item?.conditions.sort()).toEqual([...conditions].sort());
  expect(item?.colors).toEqual(['ultramarine']);
  expect(item?.storage).toEqual([128]);
});
it.each([
  ["I don't want used.", 'I prefer new phones', ['new', 'open_box']],
  ["I don't want used.", "I don't want used", ['new', 'used']],
  ["I don't want used.", "I don't want used", ['new']],
  ["I don't want used or open box.", "I don't want used", ['new', 'open_box']],
  [
    "I don't want used, open box or demo.",
    "I don't want used",
    ['new', 'open_box'],
  ],
  ["I don't want used. No red.", "I don't want used", ['new', 'open_box']],
  [
    "I don't want used. I need it unlocked.",
    "I don't want used",
    ['new', 'open_box'],
  ],
  [
    "I don't want used. It must be factory sealed.",
    "I don't want used",
    ['new', 'open_box'],
  ],
  ["I don't want used. No 128 GB.", "I don't want used", ['new', 'open_box']],
] as [
  string,
  string,
  Conditions,
][])('keeps other requirements and unproven complements unverified for %s', (text, evidence, conditions) => {
  expect(check(text, evidence, conditions)?.unverifiedRequirements).toBe(true);
});

it.each([
  ['New only please. Can you check again?', 'New only please.', ['new']],
  ['Open box only. What does that cost?', 'Open box only', ['open_box']],
  [
    'I bought a new case only. Can you check again?',
    'new case only',
    ['new', 'open_box'],
  ],
  [
    'Not new only please. Can you check again?',
    'new only please',
    ['new', 'open_box'],
  ],
] as [
  string,
  string,
  Conditions,
][])('changes the condition set only for a whole affirmative preference in %s', (latest, conditions, expected) => {
  const result = groundPhoneShoppingPlan({
    latest,
    prior: {
      ...prior,
      targets: [
        { ...phone, colors: ['ultramarine'], conditions: ['new', 'open_box'] },
      ],
    },
    plan: {
      intent: 'lookup',
      priority: 'stock',
      budget: null,
      targets: [
        {
          ...phone,
          reference: 0,
          conditions: [conditions.startsWith('Open') ? 'open_box' : 'new'],
          optionEvidence: { conditions },
        },
      ],
    },
  });
  expect(result?.targets[0].conditions).toEqual(expected);
  expect(result?.targets[0].colors).toEqual(['ultramarine']);
});

it('verifies a complete condition sentence in a longer citation', () => {
  const latest = 'New only please. Can you check again?';
  const result = groundPhoneShoppingPlan({
    latest,
    prior: {
      ...prior,
      targets: [{ ...phone, conditions: ['new', 'open_box'] }],
    },
    plan: {
      intent: 'lookup',
      priority: 'stock',
      budget: null,
      targets: [
        {
          ...phone,
          reference: 0,
          conditions: ['new'],
          optionEvidence: { conditions: latest },
        },
      ],
    },
  });
  expect(result?.targets[0].conditions).toEqual(['new']);
});

it('verifies the cited condition when the quote spans the whole request', () => {
  const latest =
    'I don’t want used. I prefer ultramarine as the finish. Do you have it?';
  const item = check(latest, latest, ['new', 'open_box']);
  expect(item?.unverifiedRequirements).toBeFalsy();
  expect(item?.conditions).toEqual(['new', 'open_box']);
  expect(item?.colors).toEqual(['ultramarine']);
});

it.each([
  ["I don't want like new.", ['used', 'open_box']],
  ["I don't want like-new.", ['used', 'open_box']],
  ['I prefer used but not new.', ['used', 'open_box']],
  ["I don't want used. No 256 GB.", ['new', 'open_box']],
] as [
  string,
  Conditions,
][])('leaves disputed or partial condition spans unverified for %s', (latest, conditions) => {
  expect(check(latest, latest, conditions)?.unverifiedRequirements).toBe(true);
});

it.each([
  'like new',
  'like-new',
  'second-hand',
  'pre-owned',
])('only accepts the used complement for %s', (alias) => {
  const latest = `I don’t want ${alias}.`;
  const accepted = check(latest, latest, ['open_box', 'new']);
  expect(accepted?.unverifiedRequirements).toBeFalsy();
  expect(accepted?.conditions).toEqual(['new', 'open_box']);
  expect(
    check(latest, latest, ['open_box', 'used'])?.unverifiedRequirements
  ).toBe(true);
});

it.each([
  'midnight',
  'teal',
  '256 gigabytes',
])('keeps an independent %s exclusion unverified', (option) => {
  expect(
    check(`I don't want used. No ${option}.`, "I don't want used", [
      'new',
      'open_box',
    ])?.unverifiedRequirements
  ).toBe(true);
});

it('does not clear an independent exclusion of a custom finish', () => {
  expect(
    check("I don't want used. No ultramarine.", "I don't want used", [
      'new',
      'open_box',
    ])?.unverifiedRequirements
  ).toBe(true);
});
it.each([
  "I don't like new.",
  "I don't want ultramarine and I don't want used.",
])('cannot certify a partial exclusion in %s', (latest) => {
  expect(
    check(latest, latest, ['new', 'open_box'])?.unverifiedRequirements
  ).toBe(true);
});
it.each([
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
it('keeps a stricter condition', () => {
  const latest = "I don't want used. New only please.";
  expect(
    check(latest, latest, ['new', 'open_box'])?.unverifiedRequirements
  ).toBe(true);
});
it('consumes the complete exclusion', () => {
  expect(
    check('Exclude used.', 'Exclude used.', ['new', 'open_box'])
      ?.unverifiedRequirements
  ).toBeFalsy();
});
