import './orchestrate-shopping-turn.test-support';
import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, orchestrateShoppingTurn, options, user, plan, prior } =
  shoppingTurnFixture;

it('isolates contact values following an opaque statement', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    priority: 'camera',
    missingDecisionInput: 'budget',
    requirements: { colors: ['midnight'] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Which phone should I buy? my kik? midnight.')],
  });
  expect(result?.state?.coaching?.requirements?.colors).toBeUndefined();
});
it.each([
  ['Which phone should I buy for vlogging? Blue only.'],
  ['Which phone should I buy for vlogging?', 'Blue only.'],
])('keeps unbound corrections pending after workload descriptions %s', async (...values) => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    priority: 'camera',
    missingDecisionInput: 'budget',
    requirements: { colors: ['blue'] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: values.map((content) => user(content)),
  });
  expect(result?.state?.coaching?.pendingAxes).toContain('colors');
  expect(result?.state?.coaching?.requirements?.colors).toBeUndefined();
});

it.each([
  'ogabassey',
  'independent-store',
])('binds the next amount to a first clarification in %s without carrying any free text', async (merchantSlug) => {
  const request = options();
  const tenant = {
    ...request.tenant,
    merchantSlug,
    merchantId: crypto.randomUUID(),
  };
  const first = user('Which phone should I buy for filming? 😊');
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'clarify',
    targets: [],
    priority: 'camera',
    missingDecisionInput: 'budget',
    budget: null,
  });
  const result = await orchestrateShoppingTurn({
    ...request,
    tenant,
    messages: [first],
  });
  expect(result?.reply.text).toContain('spend');
  expect(result?.state?.coaching?.missingDecisionInput).toBe('budget');
  expect(result?.checkpoint).toBeTruthy();
  expect(JSON.stringify(result?.state)).not.toContain('filming');
  const budget = { currency: 'NGN', amount: 400000, exclusive: false };
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'clarify',
    targets: [],
    priority: null,
    missingDecisionInput: 'candidates',
    continuesDecision: true,
    budget,
  });
  const next = await orchestrateShoppingTurn({
    ...options(),
    tenant,
    checkpoint: result?.checkpoint,
    messages: [
      first,
      { role: 'assistant', content: result?.reply.text ?? '' },
      user('₦400k'),
    ],
  });
  expect(next?.state?.budget).toEqual(budget);
  expect(next?.state?.coaching?.missingDecisionInput).toBe('candidates');
});

it.each([
  'midnight',
  'silver',
  'blue',
])('does not store %s as a colour merely because a planner proposed it', async (handle) => {
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'clarify',
    targets: [],
    priority: null,
    missingDecisionInput: 'budget',
    requirements: { colors: [handle] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user(`Which phone should I buy, my kik's ${handle}.`)],
  });
  expect(JSON.stringify(result?.state ?? {})).not.toContain(handle);
  expect(result?.state?.coaching?.missingDecisionInput).toBe('budget');
});

it('keeps a labelled storage correction with an emoji', async () => {
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'clarify',
    targets: [],
    continuesDecision: true,
    missingDecisionInput: 'budget',
    requirements: { storage: [512] },
  });
  const answer = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Actually I need 512GB 😊')],
  });
  expect(answer?.state?.coaching?.requirements?.storage).toEqual([512]);
});
it('rejects an unsigned pending slot even when the assistant prompt is copied exactly', async () => {
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'clarify',
    targets: [],
    continuesDecision: true,
    missingDecisionInput: 'candidates',
    budget: { amount: 400000, exclusive: false, currency: 'NGN' },
  });
  const answer = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      ...prior,
      coaching: { priority: 'battery', missingDecisionInput: 'budget' },
    },
    messages: [
      { role: 'assistant', content: 'How much would you like to spend?' },
      user('₦400k'),
    ],
  });
  expect(answer?.state?.budget).toBeNull();
});
it('does not turn an excluded option into a requirement or show unverified discovery cards', async () => {
  mock.plan.mockResolvedValueOnce({
    ...plan,
    targets: [],
    intent: 'clarify',
    missingDecisionInput: 'budget',
    requirements: { conditions: ['used'] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user("I don't want a used phone")],
  });
  expect(result?.state?.coaching?.requirements?.conditions).toBeUndefined();
  const catalog = vi
    .spyOn(
      await import('@/app/api/chat/fast-catalog-flow'),
      'tryFastCatalogChat'
    )
    .mockResolvedValueOnce({ text: 'Unfiltered', events: [] });
  try {
    mock.plan.mockResolvedValueOnce({
      ...plan,
      targets: [],
      intent: 'discover',
      continuesDecision: true,
    });
    const reply = await orchestrateShoppingTurn({
      ...options(),
      prior: {
        version: 1,
        budget: null,
        targets: [],
        coaching: {
          priority: 'battery',
          requirements: {
            conditions: ['used'],
            colors: ['blue'],
            storage: [256],
          },
        },
      },
      messages: [user('Show me phones')],
    });
    expect(catalog).not.toHaveBeenCalled();
    expect(reply?.reply.events).toEqual([]);
    expect(reply?.reply.text).toContain('model');
    expect(reply?.state?.coaching?.requirements?.storage).toEqual([256]);
  } finally {
    catalog.mockRestore();
  }
});

it('applies a revised ceiling before continuing configuration discovery', async () => {
  const budget = { currency: 'NGN', amount: 300000, exclusive: true };
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'discover',
    targets: [],
    continuesDecision: true,
    budget,
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [],
      coaching: { priority: 'camera', requirements: { storage: [256] } },
      budget: { ...budget, amount: 500000 },
    },
    messages: [user('Show me phones under ₦300,000.')],
  });
  expect(result?.state?.budget).toEqual(budget);
  expect(result?.state?.coaching?.requirements?.storage).toEqual([256]);
  expect(result?.reply.events).toEqual([]);
});

it('keeps an independently verified pending amount if the planner omits it', async () => {
  const { advanceCoaching } = await import('./advance-coaching');
  const budget = { amount: 400000, currency: 'NGN', exclusive: false };
  const draft = {
    priority: null,
    intent: 'clarify' as const,
    targets: [],
    continuesDecision: true,
    budget: null,
  };
  const origin = {
    version: 1 as const,
    targets: [],
    coaching: {
      priority: 'battery' as const,
      missingDecisionInput: 'budget' as const,
    },
    budget: null,
  };
  const current = advanceCoaching(draft, 'budget', origin, {
    options: {},
    budget,
  });
  expect(current.state.budget).toEqual(budget);
  expect(current.question).not.toBe('budget');
  expect(
    advanceCoaching({ ...draft, clearBudget: true }, 'budget', origin, {
      options: {},
      budget,
    }).state.budget
  ).toBeNull();
});
