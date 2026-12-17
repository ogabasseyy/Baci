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

it('repeats attached selection constraints on each abbreviated operand', () => {
  const expanded = verifiesFamilySuffix(
    ['iphone 12', 'iphone 13'],
    'Which used blue 256 GB iPhone should I buy, the 12 or the 13?'
  );
  expect(expanded).toContain(
    'used blue 256 GB iphone 12 or the used blue 256 GB iphone 13'
  );
});

it.each([
  'Pro',
  'Pro Max',
  'Plus',
  'mini',
  'SE',
  'Ultra',
])('rejects a shared %s edition on base models', (label) => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      `Which iPhone ${label} should I get, the 12 or the 13?`
    )
  ).toBeUndefined();
});
it('shares capacity after the family name', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone would you recommend with 256 GB, the 12 or the 13?'
    )
  ).toContain('256 GB iphone 12 or the 256 GB iphone 13');
});
it.each([
  'has a better camera',
  'takes better pictures',
])('allows shared comparison %s', (phrase) => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      `Which iPhone ${phrase}, 12 or 13?`
    )
  ).toBeTruthy();
});
it('does not expand a shared unsupported bound', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone would you recommend with at least 256 GB, the 12 or the 13?'
    )
  ).toBeUndefined();
});
it.each([
  ['with 256 GB would you recommend', true],
  ['would you buy for my photos that take up 256 GB', false],
] as const)('respects attachment %s', (phrase, expected) => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      `Which iPhone ${phrase}, the 12 or the 13?`
    )?.includes('256 GB iphone 13')
  ).toBe(expected);
});
it('shares both modifiers around a question', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone with 256 GB should I get in blue, the 12 or the 13?'
    )
  ).toContain('blue 256 GB iphone 13');
});
it('rejects a later edition', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone should I buy in the Pro Max version, the 12 or the 13?'
    )
  ).toBeUndefined();
});
it('isolates configuration before a comparison', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone with 256 GB has a better camera, the 12 or the 13?'
    )
  ).toContain('256 GB iphone 13');
});
it('does not promote photography style to a finish', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone is better for taking pictures in black and white, the 12 or the 13?'
    )
  ).not.toContain('black white iphone');
});
it('shares a purchase condition', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone should I buy brand new, the 12 or the 13?'
    )
  ).toContain('new iphone 13');
});
it('preserves the original question for downstream reasoning', async () => {
  const { compileShoppingIntent } = await import('./compile-shopping-intent');
  const latest = 'Which iPhone fits my budget, 12 or 13?';
  expect(
    compileShoppingIntent(
      {
        intent: 'recommend',
        priority: 'price',
        budget: null,
        targets: ['iphone 12', 'iphone 13'].map((model) => ({
          model,
          colors: [],
          conditions: [],
          storage: [],
        })),
      },
      'NGN',
      undefined,
      latest
    )?.latest
  ).toBe(latest);
});
it('rejects shared unsupported SIM constraints', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone should I buy with dual SIM, 12 or 13?'
    )
  ).toBeUndefined();
});
it('retains attached storage predicates', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone has 256 GB of storage, the 12 or the 13?'
    )
  ).toContain('256 GB iphone 13');
});
it('grounds shared independent requirements', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone should I buy if I need 256 GB, the 12 or the 13?'
    )
  ).toContain('256 GB iphone 13');
});
it('checks edition prefixes', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which of the Pro iPhone models should I get, the 12 or the 13?'
    )
  ).toBeUndefined();
});
it('keeps configuration ahead of purpose', () => {
  expect(
    verifiesFamilySuffix(
      ['iphone 12', 'iphone 13'],
      'Which iPhone would you recommend with 256 GB for recording videos, the 12 or the 13?'
    )
  ).toContain('256 GB iphone 13');
});
it('keeps the original topic', async () => {
  const { groundPhoneShoppingPlan } = await import(
    './ground-phone-shopping-plan'
  );
  expect(
    groundPhoneShoppingPlan({
      latest: 'Which iPhone has a better camera, 12 or 13?',
      plan: {
        intent: 'compare',
        priority: null,
        budget: null,
        targets: ['iphone 12', 'iphone 13'].map((model) => ({
          model,
          storage: [],
          colors: [],
          conditions: [],
        })),
      },
    })?.priority
  ).toBe('camera');
});
