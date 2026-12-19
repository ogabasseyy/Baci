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

it('rejects a non-user final event before pruning system history', async () => {
  const turn = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('My prior message'), { role: 'system', content: 'end' }],
  });
  expect(turn).toBeNull();
  expect(mock.plan).not.toHaveBeenCalled();
});
it('keeps a payment answer outside the worker even after the planner has trimmed the exchange', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv(
    'EKAETTE_PRIVATE_SIGNING_KEY',
    generateKeyPairSync('ed25519')
      .privateKey.export({ format: 'der', type: 'pkcs8' })
      .toString('base64')
  );
  try {
    await orchestrateShoppingTurn({
      ...options(),
      messages: [
        user('I just paid.'),
        { role: 'assistant', content: 'How much was debited?' },
        user('₦400k'),
      ],
    });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it('records an unresolved currency question and accepts its next numeric answer', async () => {
  const { shoppingCheckpoint, hasPendingReceipt } = await import(
    './shopping-checkpoint'
  );
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const before = {
    ...prior,
    targets: [{ ...target, model: 'iphone 12' }],
    budget: { currency: 'NGN', amount: 300000, exclusive: false },
  };
  const first = await orchestrateShoppingTurn({
    ...request('How much is the iPhone 15 under USD 500?'),
    prior: before,
  });
  expect(first?.state?.budget).toBeNull();
  expect(first?.checkpoint).toBeDefined();
  if (!first?.checkpoint) throw Error('No budget question');
  const state = await shoppingCheckpoint(options().tenant.merchantId).read(
    first.checkpoint,
    first.reply.text
  );
  expect(hasPendingReceipt(state)).toBe(true);
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: 'battery',
    continuesDecision: true,
    budget: null,
    missingDecisionInput: 'candidates',
  });
  const next = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: first.checkpoint,
    messages: [
      { role: 'assistant', content: first.reply.text },
      user('500000'),
    ],
  });
  expect(next?.state?.targets[0].model).toBe('iphone 15');
  expect(mock.snapshot).toHaveBeenCalled();
  expect(mock.plan).toHaveBeenCalledTimes(1);
  expect(next?.state?.budget).toEqual({
    currency: 'NGN',
    amount: 500000,
    exclusive: true,
  });
});
it.each([
  ['How much is the iPhone 15 under USD 500?', null, 'iphone 15', 256, 'blue'],
  [
    'How much is the second one under USD 500?',
    'second',
    'iphone 15',
    128,
    'red',
  ],
  [
    'How much is the first one in black under USD 500?',
    'first',
    'iphone 15',
    128,
    'black',
  ],
] as const)('resolves the configured selection before a currency correction for %s', async (question, subject, model, size, color) => {
  const { shoppingProvider } = await import('./shopping-provider');
  const { shoppingCheckpoint, hasPendingReceipt } = await import(
    './shopping-checkpoint'
  );
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: null,
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const before = {
    ...prior,
    targets: [
      { ...target, model: subject === 'first' ? 'iphone 15' : 'iphone 12' },
      {
        ...target,
        model: subject === 'second' ? 'iphone 15' : 'iphone 13',
        colors: ['red'],
      },
    ],
    coaching: {
      priority: null,
      requirements: { storage: [256], colors: ['blue'] },
    },
    budget: { currency: 'NGN', amount: 300000, exclusive: false },
  };
  const first = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice({ action: 'price', subject, priority: null });
    return orchestrateShoppingTurn({ ...request(question), prior: before });
  });
  expect(first?.state?.budget).toBeNull();
  expect(first?.checkpoint).toBeDefined();
  if (!first?.checkpoint) throw Error('No budget question');
  const state = await shoppingCheckpoint(options().tenant.merchantId).read(
    first.checkpoint,
    first.reply.text
  );
  expect(hasPendingReceipt(state)).toBe(true);
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: 'battery',
    continuesDecision: true,
    budget: null,
    missingDecisionInput: 'candidates',
  });
  const next = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: first.checkpoint,
    messages: [
      { role: 'assistant', content: first.reply.text },
      user('500000'),
    ],
  });
  expect(next?.state?.targets).toContainEqual(
    expect.objectContaining({ model, storage: [size], colors: [color] })
  );
  expect(mock.snapshot).toHaveBeenCalled();
  expect(mock.plan).toHaveBeenCalledTimes(1);
  const savedSelection = next?.state?.targets.find((t) => t.model === model);
  if (subject) {
    expect(next?.state?.budget).toBeNull();
    expect(
      next?.state?.targets.find((t) => t.model !== model)?.budget?.amount
    ).toBe(300000);
    expect(next?.state?.focusedIndex).toBe(subject === 'second' ? 1 : 0);
  }
  expect(subject ? savedSelection?.budget : next?.state?.budget).toEqual({
    currency: 'NGN',
    amount: 500000,
    exclusive: true,
  });
});
it('asks about an unverifiable requirement without guessing a new spending limit', async () => {
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    targets: [],
    priority: 'price',
    budget: null,
    unverifiedRequirements: true,
  });
  const answer = await orchestrateShoppingTurn(
    request('How much is the Galaxy S24 Ultra 16GB RAM?')
  );
  expect(answer?.reply.events).toEqual([]);
  expect(answer?.reply.text).toMatch(/can’t verify|couldn’t verify/i);
  expect(answer?.reply.text).not.toMatch(/spend|budget/i);
});
it('keeps financing consent and verified requirements when only the budget is being replaced', async () => {
  const saved = {
    ...prior,
    journey: { situation: 'save_first' as const, creditDeclined: true },
    coaching: {
      priority: 'camera' as const,
      researchFocus: 'video' as const,
      requirements: { colors: ['blue'] },
    },
    budget: { currency: 'NGN', amount: 400000, exclusive: true },
  };
  mock.plan.mockResolvedValueOnce({
    intent: 'clarify',
    priority: null,
    targets: [],
    budget: null,
    needsBudget: true,
    missingDecisionInput: 'budget',
  });
  const next = await orchestrateShoppingTurn({
    ...request('Show iPhone 15 under USD 900'),
    prior: saved,
  });
  expect(next?.state?.budget).toBeNull();
  expect(next?.state?.journey).toEqual(saved.journey);
  expect(next?.state?.coaching?.priority).toBe('camera');
  expect(next?.state?.coaching?.researchFocus).toBe('video');
  expect(next?.state?.coaching?.requirements).toEqual(
    saved.coaching.requirements
  );
});
it.each([
  ['1000000', 1000000],
  ['1250000', 1250000],
  ['My budget is ₦400k', 400000],
  ['Budget: ₦350,000', 350000],
] as const)('consumes an amount only in the receipted spending slot without calling a planner: %s', async (answer, amount) => {
  const { shoppingCheckpoint } = await import('./shopping-checkpoint');
  const prompt = 'How much would you like to spend?';
  const checkpoint = await shoppingCheckpoint(
    options().tenant.merchantId
  ).write(
    {
      version: 1,
      targets: [],
      budget: null,
      coaching: {
        priority: 'battery',
        objective: 'recommend',
        missingDecisionInput: 'budget',
      },
    },
    prompt
  );
  const next = await orchestrateShoppingTurn({
    ...options(),
    checkpoint,
    messages: [
      ...(amount === 1250000
        ? [
            user('Where is my order?'),
            {
              role: 'assistant' as const,
              content: 'Open Orders in your account.',
            },
            user('Which phone works best for filming?'),
          ]
        : []),
      { role: 'assistant', content: prompt },
      user(answer),
    ],
  });
  expect(next?.state?.budget?.amount).toBe(amount);
  expect(mock.plan).not.toHaveBeenCalled();
});
