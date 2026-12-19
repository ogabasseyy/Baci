import { expect, it } from 'vitest';
import {
  compileResolvedAction,
  lookup,
  phone,
  prior,
  resolveShoppingAction,
  type ShoppingState,
} from './resolve-shopping-action.test-support';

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
