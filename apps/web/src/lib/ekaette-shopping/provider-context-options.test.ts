import { expect, it } from 'vitest';

it('cannot substitute generic planner advice for feature evidence', async () => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const result = bindRecoveryDecision(
    {
      intent: 'recommend',
      targets: ['Candidate 1', 'Candidate 2'].map((model) => ({
        model,
        anchor: 'named' as const,
        colors: [],
        storage: [],
        conditions: [],
      })),
      priority: 'camera',
      budget: null,
      practicalAdvice: 'Try recording with both in low light.',
    },
    shoppingBrief('iPhone 12 or iPhone 13?', 'NGN', {
      action: 'recommend',
      subject: null,
      priority: 'camera',
    })
  );
  expect(result.intent).toBe('recommend');
  expect(result.practicalAdvice).toBeUndefined();
});

it('withdraws only a locally cleared requirement on a saved phone during recovery', async () => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    budget: null,
    targets: ['iphone 12', 'iphone 13'].map((model) => ({
      model,
      storage: [128],
      colors: [],
      conditions: ['used' as const],
    })),
  };
  const text = 'How much is the second one in blue, any storage?';
  const decision = bindRecoveryDecision(
    { intent: 'lookup', targets: [], priority: null, budget: null },
    shoppingBrief(
      text,
      'NGN',
      { action: 'price', subject: 'second', priority: null },
      prior
    ),
    prior
  );
  const resolved = resolveShoppingAction(
    asShoppingOperation(decision, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.query).toMatchObject([
    { model: 'iphone 13', colors: ['blue'], storage: [], conditions: ['used'] },
  ]);
});

it('binds explicit removal of a budget without requiring a replacement', async () => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    targets: ['iphone 12', 'iphone 13'].map((model) => ({
      model,
      storage: [],
      conditions: [],
      colors: [],
    })),
    budget: { amount: 400000, currency: 'NGN', exclusive: false },
  };
  const text = 'How much is the second one? Ignore my budget.';
  const action = bindRecoveryDecision(
    { intent: 'other', targets: [], budget: null, priority: null },
    shoppingBrief(
      text,
      'NGN',
      { action: 'price', priority: null, subject: 'second' },
      prior
    ),
    prior
  );
  expect(action).toMatchObject({ intent: 'lookup', clearBudget: true });
  const resolved = resolveShoppingAction(
    asShoppingOperation(action, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.query[0].model).toBe('iphone 13');
  expect(resolved?.plan.budget).toBeNull();
});
it('carries an option withdrawal while waiting for the shortlist', async () => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const prior = {
    version: 1 as const,
    targets: [],
    budget: null,
    coaching: {
      priority: 'camera' as const,
      requirements: { storage: [256] },
      missingDecisionInput: 'candidates' as const,
    },
  };
  const action = bindRecoveryDecision(
    {
      intent: 'clarify',
      continuesDecision: true,
      targets: [],
      budget: null,
      priority: null,
    },
    shoppingBrief('Any storage is fine.', 'NGN', undefined, prior),
    prior
  );
  expect(action.clearRequirements).toEqual(['storage']);
});
it.each([
  'pre-owned',
  'second-hand',
  'open box',
])('accepts normalized evidence to resolve pending %s requirements', async (condition) => {
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const prior = {
    version: 1 as const,
    targets: [],
    budget: null,
    coaching: {
      priority: 'camera' as const,
      pendingAxes: ['conditions' as const],
    },
  };
  const text = `Show me a ${condition} iPhone 13`;
  const resolved = resolveShoppingAction(
    {
      intent: 'lookup',
      priority: 'price',
      continuesDecision: true,
      budget: null,
      targets: [
        {
          model: 'iphone 13',
          anchor: 'named',
          storage: [],
          colors: [],
          conditions: [condition === 'open box' ? 'open_box' : 'used'],
        },
      ],
    },
    text,
    'NGN',
    prior
  );
  expect(resolved?.query[0].model).toBe('iphone 13');
  expect(resolved?.query[0].unverifiedRequirements).toBeUndefined();
});

it.each([
  ['iPhone 14 vs the first one?', 'first', ['iphone 14', 'iphone 12']],
  [
    'Compare iPhone 14 with the first one.',
    'first',
    ['iphone 14', 'iphone 12'],
  ],
  ['The second one vs Apple iPhone 14?', 'second', ['iphone 13', 'iphone 14']],
  ['iPhone 14 256GB vs the first one?', 'first', ['iphone 14', 'iphone 12']],
] as const)('compares a named candidate with the saved operand in %s', async (text, subject, expected) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    targets: ['iphone 12', 'iphone 13'].map((model) => ({
      model,
      storage: [128],
      conditions: [],
      colors: [],
    })),
    budget: null,
  };
  const action = bindRecoveryDecision(
    { intent: 'compare', targets: [], priority: null, budget: null },
    shoppingBrief(
      text,
      'NGN',
      { action: 'compare', priority: null, subject },
      prior
    ),
    prior
  );
  const resolved = resolveShoppingAction(
    asShoppingOperation(action, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.query.map((item) => item.model)).toEqual(expected);
  expect(
    resolved?.query.find((item) => item.model !== 'iphone 14')?.storage
  ).toEqual([128]);
  if (text.includes('256GB')) expect(resolved?.query[0].storage).toEqual([256]);
});

it.each([
  [
    'Compare iPhone 14 under ₦400k with the first one under ₦350k',
    400000,
    350000,
  ],
  ['iPhone 12 under ₦400k vs iPhone 14', 400000, undefined],
  ['Compare iPhone 12 under ₦400k with iPhone 14 under ₦550k', 400000, 550000],
  ['iPhone 14 under ₦400k vs the first one', 400000, undefined],
] as const)('keeps each price limit on its own operand: %s', async (text, left, right) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveShoppingAction } = await import('./resolve-shopping-action');
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const prior = {
    version: 1 as const,
    targets: ['iphone 12', 'iphone 13'].map((model) => ({
      model,
      storage: [],
      conditions: [],
      colors: [],
    })),
    budget: null,
  };
  const action = bindRecoveryDecision(
    { intent: 'compare', targets: [], priority: null, budget: null },
    shoppingBrief(
      text,
      'NGN',
      {
        action: 'compare',
        priority: null,
        subject: text.includes('first') ? 'first' : null,
      },
      prior
    ),
    prior
  );
  const resolved = resolveShoppingAction(
    asShoppingOperation(action, prior),
    text,
    'NGN',
    prior
  );
  expect(resolved?.plan.budget).toBeNull();
  expect(resolved?.query.map((target) => target.budget?.amount)).toEqual([
    left,
    right,
  ]);
});
