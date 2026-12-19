import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const {
  mock,
  options,
  user,

  orchestrateShoppingTurn,
  prior,
  request,
  target,
} = shoppingTurnFixture;

it.each([
  undefined,
  prior,
])('returns a fresh unsupported discovery to the channel catalogue with prior %j', async (previous) => {
  const lookup = vi
    .spyOn(
      await import('@/app/api/chat/fast-catalog-flow'),
      'tryFastCatalogChat'
    )
    .mockResolvedValueOnce(null);
  try {
    mock.plan.mockResolvedValueOnce({
      intent: 'discover',
      priority: null,
      targets: [],
      budget: null,
      continuesDecision: false,
    });
    expect(
      await orchestrateShoppingTurn({
        ...options(),
        prior: previous,
        messages: [user('Show me smartwatches')],
      })
    ).toBeNull();
  } finally {
    lookup.mockRestore();
  }
});
it('binds a visible discovery slot and rechecks the same listing after currency clarification', async () => {
  const { shoppingProvider } = await import('./shopping-provider');
  const { item } = (await import('./run-phone-shopping-history.test-support'))
    .phoneShoppingFixture;
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const saved = {
    ...prior,
    targets: [],
    displayed: [null, { model: 'iphone 15', productId: item.id }],
  };
  const pending = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'price',
      subject: 'second',
      priority: null,
    });
    return orchestrateShoppingTurn({
      ...request('What is the price of the second one under USD 500?'),
      prior: saved,
    });
  });
  expect(pending?.state?.productIds).toEqual([item.id]);
  expect(pending?.state?.targets[0]?.model).toBe('iphone 15');
  if (!pending?.checkpoint) throw Error('Missing receipt');
  const resumed = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: pending.checkpoint,
    messages: [
      { role: 'assistant', content: pending.reply.text },
      user('500000'),
    ],
  });
  expect(resumed?.reply.events[0]?.products[0]?.id).toBe(item.id);
  expect(mock.plan).toHaveBeenCalledTimes(1);
});
it.each([
  'a gaming laptop',
  'a linen dress',
])('does not suspend a saved phone for a new request about %s', async (name) => {
  const { shoppingProvider } = await import('./shopping-provider');
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const pending = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'price',
      subject: null,
      priority: null,
    });
    return orchestrateShoppingTurn(
      request(`How much is ${name} under USD 500?`)
    );
  });
  expect(pending?.state?.coaching?.missingDecisionInput).toBe('budget');
  expect(pending?.state?.coaching?.pendingLookup).toBeUndefined();
});
it('does not substitute another listing for a saved recommendation while collecting a spending limit', async () => {
  const { shoppingProvider } = await import('./shopping-provider');
  const missing = 'eeeeeeee-1111-4111-8111-111111111111';
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const pending = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'price',
      subject: 'recommendation',
      priority: null,
    });
    return orchestrateShoppingTurn({
      ...request('How much is your pick under USD 500?'),
      prior: {
        ...prior,
        targets: [{ ...target, storage: [], colors: [] }],
        productIds: [missing],
        suggestion: { index: 0, gb: 128 },
      },
    });
  });
  expect(pending?.state?.coaching?.pendingLookup).toBe('price');
  if (!pending?.checkpoint) throw Error('No receipt');
  const resumed = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: pending.checkpoint,
    messages: [
      { role: 'assistant', content: pending.reply.text },
      user('500000'),
    ],
  });
  expect(resumed?.reply.events).toEqual([]);
  expect(resumed?.reply.text).toMatch(/original listing/i);
  expect(mock.plan).toHaveBeenCalledTimes(1);
});

it.each([
  ['Compare the first one with iPhone 14 under USD 500', 0],
  ['Compare iPhone 14 with the first one under USD 500', 1],
] as const)('keeps the listing slot through a currency correction for %s', async (question, index) => {
  const { shoppingProvider } = await import('./shopping-provider');
  const missing = 'eeeeeeee-1111-4111-8111-111111111111';
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const pending = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({
      action: 'compare',
      subject: 'first',
      priority: null,
    });
    return orchestrateShoppingTurn({
      ...request(question),
      prior: {
        version: 1,
        targets: [],
        budget: null,
        displayed: [{ model: 'iphone 15', productId: missing }],
      },
    });
  });
  expect(pending?.state?.coaching?.pendingLookup).toBe('compare');
  expect(pending?.state?.productIds).toEqual(
    index === 0 ? [missing, null] : [null, missing]
  );
  if (!pending?.checkpoint) throw Error('No receipt');
  const resumed = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: pending.checkpoint,
    messages: [
      { role: 'assistant', content: pending.reply.text },
      user('500000'),
    ],
  });
  expect(resumed?.reply.events).toEqual([]);
  expect(resumed?.state?.productIds?.[index]).toBe(missing);
  expect(resumed?.state?.budget).toMatchObject({
    amount: 500000,
    exclusive: true,
  });
  expect(mock.plan).toHaveBeenCalledTimes(1);
});
