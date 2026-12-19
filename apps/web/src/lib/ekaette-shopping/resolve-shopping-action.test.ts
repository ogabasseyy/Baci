import { expect, it } from 'vitest';
import type { ShoppingState } from '@/schemas/ekaette-shopping-state';
import { compileResolvedAction } from './compile-resolved-action';
import { rememberCheckedChoice } from './remember-checked-choice';
import { resolveShoppingAction } from './resolve-shopping-action';

const phone = { model: 'iphone 12', conditions: [], colors: [], storage: [] };
const prior: ShoppingState = {
  version: 1,
  targets: [phone, { ...phone, model: 'iphone 13' }],
  budget: null,
  suggestion: { index: 0, gb: 256, condition: 'used' },
  focusedIndex: 1,
};
const lookup = { intent: 'lookup', priority: 'stock', budget: null };
const ref = { ...phone, anchor: 'recommendation', reference: 0 };
const run = (text: string, changes: object, saved = prior) =>
  resolveShoppingAction(
    { ...lookup, targets: [{ ...ref, ...changes }] },
    text,
    'NGN',
    saved
  );
it('uses the suggested tier once and persists only explicit edits', () => {
  const result = run('Do you have that exact storage in blue?', {
    colors: ['blue'],
    reuse: ['storage'],
  });
  expect(result?.query[0]).toMatchObject({
    colors: ['blue'],
    storage: [256],
    conditions: [],
  });
  expect(result?.saved[0]).toMatchObject({
    colors: ['blue'],
    storage: [],
    conditions: [],
  });
});
it('rejects contradictory identity even with a plausible focus', () => {
  expect(
    run('the one you recommended', { model: 'iphone 13', reference: 1 })
  ).toBeNull();
});
it.each([
  'I don’t want used. Blue only please.',
  'Blue please, unworn or open box.',
  'I said blue. No pre-owned ones.',
])('applies positive and excluded values together for %s', (text) => {
  const saved = {
    ...prior,
    targets: [{ ...phone, colors: ['red'] }, prior.targets[1]],
  };
  expect(
    run(text, { colors: ['blue'], excludeConditions: ['used'] }, saved)
      ?.saved[0]
  ).toMatchObject({ colors: ['blue'], conditions: ['new', 'open_box'] });
});
it('preserves every alternative even across sentences', () => {
  expect(
    run(
      'I prefer blue, but green would be fine. I prefer new. Open box would be fine.',
      { colors: ['blue', 'green'], conditions: ['new', 'open_box'] }
    )?.saved[0]
  ).toMatchObject({
    colors: ['blue', 'green'],
    conditions: ['new', 'open_box'],
  });
});
it('applies all shared filters without reconstructing a sentence', () => {
  const result = resolveShoppingAction(
    {
      ...lookup,
      intent: 'recommend',
      targets: prior.targets.map((t) => ({
        ...t,
        anchor: 'named',
        conditions: ['new'],
        storage: [256],
      })),
    },
    'Which iPhone should I buy brand new if I need 256 GB, the 12 or the 13?',
    'NGN'
  );
  expect(result?.query.map((t) => [t.storage, t.conditions])).toEqual([
    [[256], ['new']],
    [[256], ['new']],
  ]);
});
it('does not invent choices from colour idioms, old equipment or accessory context', () => {
  const result = run(
    'Any red flags for shooting black and white? My old phone has 128GB.',
    {}
  );
  expect(result?.query).toEqual([phone]);
});
it('rejects fabricated models, unsupported storage, unmentioned finishes and currency mismatches', () => {
  expect(run('Show me that one', { storage: [512] })).toBeNull();
  expect(run('Show me that one', { colors: ['blue'] })).toBeNull();
  expect(run('Show me that one', { model: 'iphone 15' })).toBeNull();
  expect(
    resolveShoppingAction(
      {
        ...lookup,
        targets: [ref],
        budget: { amount: 500000, currency: 'USD', exclusive: false },
      },
      '$500k',
      'NGN',
      prior
    )
  ).toBeNull();
});

it('does not turn an echoed suggestion into a lasting storage requirement', () => {
  const changed = run('Can I get your pick in blue?', {
    anchor: 'saved',
    storage: [256],
    colors: ['blue'],
  });
  expect(changed?.saved[0]).toMatchObject({ storage: [], colors: ['blue'] });
  expect(changed?.query[0]).toMatchObject({ storage: [256], colors: ['blue'] });
  expect(
    run('Can I get the 256 GB in blue?', { storage: [256], colors: ['blue'] })
      ?.saved[0].storage
  ).toEqual([256]);
});
it('distinguishes an omitted requirement from its withdrawal', () => {
  const locked = {
    ...prior,
    targets: [{ ...phone, unverifiedRequirements: true as const }],
  };
  expect(
    run('Good, what about in blue?', { colors: ['blue'] }, locked)?.query[0]
      .unverifiedRequirements
  ).toBe(true);
  expect(
    run(
      'Forget the unlocked requirement',
      { unverifiedRequirements: false },
      locked
    )?.query[0].unverifiedRequirements
  ).toBeUndefined();
});
it.each([
  'Which iPhone is better, 12 or 13 Pro?',
  'Which iPhone can I finance for 12 or 13 months?',
  'iPhone 12 or 13 Pro for photos?',
])('does not turn other identifiers into base models in %s', (text) => {
  expect(
    resolveShoppingAction(
      {
        ...lookup,
        targets: prior.targets.map((t) => ({ ...t, anchor: 'named' })),
      },
      text,
      'NGN'
    )
  ).toBeNull();
});
it('retains the recommended listing when the provider repeats a common spending limit', () => {
  const budget = { amount: 600000, currency: 'NGN', exclusive: true };
  const before = {
    ...prior,
    budget,
    targets: prior.targets.map((t) => ({ ...t, budget })),
    productIds: [
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ],
  };
  const action = resolveShoppingAction(
    {
      ...lookup,
      budget,
      targets: [
        { ...ref, colors: ['blue'], storage: [256], reuse: ['storage'] },
      ],
    },
    'Is your pick available in blue?',
    'NGN',
    before
  );
  if (!action) throw new Error('expected a lookup');
  const after = rememberCheckedChoice(before, action, {
    version: 1,
    budget,
    targets: action.saved,
    productIds: [before.productIds[0]],
  });
  expect(after.suggestion).toEqual(before.suggestion);
  expect(after.targets[0].storage).toEqual([]);
  expect(after.targets[0].colors).toEqual(['blue']);
  const explain = resolveShoppingAction(
    {
      ...lookup,
      intent: 'recommend',
      targets: [ref],
      buyingGoal: { explain: true, use: 'everyday', preferredGB: 256 },
    },
    'Why that one?',
    'NGN',
    after
  );
  expect(explain?.plan.buyingGoal?.explain).toBe(true);
});
it('does not erase a narrower item limit when the shared budget is echoed', () => {
  const budget = { amount: 500000, currency: 'NGN', exclusive: true };
  const lower = { ...budget, amount: 300000 };
  const before = { ...prior, budget, targets: [{ ...phone, budget: lower }] };
  const next = resolveShoppingAction(
    { ...lookup, budget, targets: [ref] },
    'How much?',
    'NGN',
    before
  );
  expect(next?.query[0].budget).toEqual(lower);
});
it('retains a confirmed coaching limit for newly named candidates until explicitly cleared', () => {
  const budget = { currency: 'NGN', amount: 300000, exclusive: true };
  const state: ShoppingState = {
    version: 1,
    targets: [{ ...phone, budget: { ...budget, amount: 500000 } }],
    budget,
    coaching: {
      priority: 'battery',
      unverifiedRequirements: true,
      requirements: { storage: [256], colors: ['blue'], conditions: ['used'] },
      researchFocus: 'endurance',
      missingDecisionInput: 'candidates',
    },
  };
  const request = {
    ...lookup,
    intent: 'recommend',
    targets: prior.targets.map((t) => ({ ...t, anchor: 'named' })),
  };
  const separate = resolveShoppingAction(
    { ...request, intent: 'lookup', targets: request.targets.slice(0, 1) },
    'Different question, how much is the iPhone 12?',
    'NGN',
    state
  );
  expect(separate?.plan.budget).toBeNull();
  const flexible = resolveShoppingAction(
    { ...request, continuesDecision: true, clearRequirements: ['colors'] },
    'Any colour, iPhone 12 or iPhone 13?',
    'NGN',
    state
  );
  expect(flexible?.query[0]).toMatchObject({ storage: [256], colors: [] });
  const pending = resolveShoppingAction(
    {
      ...request,
      continuesDecision: true,
      targets: request.targets.map((t) => ({ ...t, storage: [256] })),
    },
    'iPhone 12 or iPhone 13?',
    'NGN',
    {
      ...state,
      coaching: {
        priority: 'battery',
        requirements: { storage: [256] },
        unverifiedRequirements: false,
        pendingAxes: ['storage'],
      },
    }
  );
  expect(pending?.query[0].unverifiedRequirements).toBe(true);
  const resolve = (clearBudget: boolean) =>
    resolveShoppingAction(
      { ...request, clearBudget, needsBudget: !clearBudget },
      'iPhone 12 or iPhone 13?',
      'NGN',
      state
    );
  const continuation = resolveShoppingAction(
    { ...request, priority: null, continuesDecision: true },
    'iPhone 12 or iPhone 13?',
    'NGN',
    state
  );
  expect(
    continuation &&
      compileResolvedAction(continuation, state, 'iPhone 12 or iPhone 13?')
  ).toMatchObject({
    topic: 'battery and charging specifications',
    researchFocus: 'endurance',
  });
  expect(continuation?.query.map((t) => t.storage)).toEqual([[256], [256]]);
  expect(continuation?.saved[0]).toMatchObject({
    colors: ['blue'],
    conditions: ['used'],
  });
  expect(continuation?.query[0].unverifiedRequirements).toBe(true);
  expect(continuation?.plan.budget).toEqual(budget);
  expect(resolve(false)?.plan.budget).toEqual(budget);
  expect(resolve(true)?.plan.budget).toBeNull();
});
it('requires new evidence before changing a confirmed condition for a continuing decision', () => {
  const state: ShoppingState = {
    version: 1,
    targets: [],
    budget: null,
    coaching: { priority: 'battery', requirements: { conditions: ['used'] } },
  };
  const action = {
    ...lookup,
    intent: 'recommend',
    continuesDecision: true,
    targets: prior.targets.map((t) => ({
      ...t,
      anchor: 'named',
      conditions: ['new'],
    })),
  };
  expect(
    resolveShoppingAction(action, 'iPhone 12 or iPhone 13?', 'NGN', state)
  ).toBeNull();
  expect(
    resolveShoppingAction(
      action,
      'New iPhone 12 or new iPhone 13?',
      'NGN',
      state
    )?.query[0].conditions
  ).toEqual(['new']);
});
it.each([
  'pre-owned',
  'second-hand',
])('uses the connector condition for %s offers', (term) => {
  const result = resolveShoppingAction(
    {
      ...lookup,
      targets: [
        { ...phone, model: 'iphone 13', anchor: 'named', conditions: ['used'] },
      ],
    },
    `Show me a ${term} iPhone 13`,
    'NGN'
  );
  expect(result?.query[0].conditions).toEqual(['used']);
});
it.each([
  ['within my budget', false],
  ['under my budget', true],
] as const)('binds a named replacement %s without a coaching object', async (phrase, exclusive) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const saved = {
    ...prior,
    budget: { amount: 300000, currency: 'NGN', exclusive: false },
  };
  const question = `Show me iPhone 13 ${phrase}`;
  const frame = shoppingBrief(
    question,
    'NGN',
    { action: 'price', subject: null, priority: null },
    saved
  );
  const proposal = bindRecoveryDecision(
    { intent: 'other', priority: null, targets: [], budget: null },
    frame,
    saved
  );
  expect(
    resolveShoppingAction(
      (await import('./as-shopping-operation')).asShoppingOperation(
        proposal,
        saved
      ),
      question,
      'NGN',
      saved
    )?.plan.budget
  ).toEqual({ ...saved.budget, exclusive });
});
