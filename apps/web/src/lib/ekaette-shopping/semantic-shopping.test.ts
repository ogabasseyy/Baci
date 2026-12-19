import './orchestrate-shopping-turn.test-support';
import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, orchestrateShoppingTurn, options, user, plan, prior, target } =
  shoppingTurnFixture;
it('reaches the merchant catalog without passing an AI decision to the legacy language parser', async () => {
  const legacy = await import('./ground-phone-shopping-plan');
  const spy = vi.spyOn(legacy, 'groundPhoneShoppingPlan');
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [{ ...plan.targets[0], anchor: 'named' }],
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Can you price the iPhone 15?')],
  });
  expect(spy).not.toHaveBeenCalled();
  expect(result?.reply.text).toContain('₦450,000');
  expect(result?.state?.targets[0].model).toBe('iphone 15');
});
it('never falls back to a stale option on a contradictory reference', async () => {
  const saved = {
    ...prior,
    targets: [target, { ...target, model: 'iphone 13' }],
    focusedIndex: 1,
    suggestion: { index: 0, gb: 128 },
  };
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [
      {
        ...plan.targets[0],
        model: 'iphone 13',
        anchor: 'recommendation',
        reference: 1,
      },
    ],
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('How much is your pick?')],
    prior: saved,
  });
  expect(mock.snapshot).not.toHaveBeenCalled();
  expect(result?.state?.targets).toEqual(saved.targets);
  expect(result?.reply.events).toEqual([]);
});
it.each([
  'allowed',
  'denied',
])('does not infer preferences on model failure or admission refusal (%s)', async (status) => {
  mock.admit.mockResolvedValue(status);
  mock.plan.mockResolvedValue(null);
  const request = {
    ...options(),
    prior,
    messages: [user('What about blue 256GB?')],
  };
  const result = await orchestrateShoppingTurn(request);
  expect(result?.state).toEqual(prior);
  expect(result?.reply.events).toEqual([]);
  expect(result?.reply.text).toContain('try again');
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it('lets a new guest use the stateless pilot only after an unsuccessful decision', async () => {
  mock.plan.mockResolvedValue(null);
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('How much is the iPhone 15?')],
  });
  expect(result).toBeNull();
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it('scopes a real conversation checkpoint to the merchant and Chatwoot conversation even with identical catalog names', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [{ ...plan.targets[0], anchor: 'named' }],
  });
  const tenant = {
    ...options().tenant,
    merchantSlug: 'another-device-shop',
    merchantId: '33333333-3333-4333-8333-333333333333',
  };
  const request = {
    ...options(),
    tenant,
    conversationId: 18,
    messages: [user('Price for iPhone 15?')],
  };
  const first = await orchestrateShoppingTurn(request);
  expect(first?.checkpoint).toBeTruthy();
  expect(mock.snapshot).toHaveBeenCalledWith(
    undefined,
    expect.objectContaining({ merchantId: tenant.merchantId })
  );
  mock.plan.mockResolvedValue({
    intent: 'recheck',
    readAnchor: 'saved',
    selectionIndex: 0,
    targets: [],
    priority: 'price',
    budget: null,
  });
  const follow = {
    ...request,
    messages: [user('Still there?')],
    checkpoint: first?.checkpoint,
  };
  const ok = await orchestrateShoppingTurn(follow);
  expect(ok?.state?.targets[0].model).toBe('iphone 15');
  mock.snapshot.mockClear();
  for (const other of [
    { tenant: options().tenant },
    { conversationId: 19 },
    { conversationId: undefined },
  ]) {
    const cross = await orchestrateShoppingTurn({ ...follow, ...other });
    expect(cross?.state).toBeUndefined();
    expect(cross?.reply.events).toEqual([]);
  }
  expect(mock.snapshot).not.toHaveBeenCalled();
  mock.plan.mockResolvedValue({
    intent: 'orders',
    targets: [],
    priority: null,
    budget: null,
  });
  expect(await orchestrateShoppingTurn(request)).toBeNull();
});
it('retains the original comparison and recommendation through a successful edit of one selected finish', async () => {
  const { item } = (await import('./run-phone-shopping-history.test-support'))
    .phoneShoppingFixture;
  mock.snapshot.mockResolvedValue({
    status: 'found',
    value: {
      kind: 'product',
      product: {
        ...item,
        has_variants: true,
        product_variants: [
          {
            id: crypto.randomUUID(),
            product_id: item.id,
            attributes: { storage: '128GB', color: 'Blue' },
            condition: 'used',
            price_override: 420000,
            stock_quantity: 2,
            in_stock: true,
          },
        ],
      },
    },
  });
  const productId = '22222222-2222-4222-8222-222222222222';
  const saved = {
    ...prior,
    targets: [
      { ...target, colors: [], storage: [] },
      { ...target, model: 'iphone 13' },
    ],
    productIds: [productId, crypto.randomUUID()],
    suggestion: { index: 0, gb: 128 },
  };
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [
      {
        ...plan.targets[0],
        anchor: 'recommendation',
        reuse: ['storage'],
        colors: ['blue'],
      },
    ],
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('That recommendation in blue please')],
    prior: saved,
  });
  expect(result?.reply.text).toContain('420,000');
  expect(result?.state?.targets).toHaveLength(2);
  expect(result?.state?.suggestion).toEqual(saved.suggestion);
  expect(result?.state?.targets[0]).toMatchObject({
    colors: ['blue'],
    storage: [],
  });
  expect(result?.state?.targets[1]).toEqual(saved.targets[1]);
});
it('blocks consecutive name corrections before the planner or prefetch', async () => {
  await orchestrateShoppingTurn({
    ...options(),
    messages: [
      { role: 'assistant', content: 'Please enter your full name.' },
      user('Ada'),
      user('Ada Okafor'),
    ],
  });
  expect(mock.plan).not.toHaveBeenCalled();
  expect(mock.admit).not.toHaveBeenCalled();
});

it.each([
  'ogabassey',
  'other-device-store',
])('asks for the missing decision input without a catalog guess for %s', async (merchantSlug) => {
  const practicalAdvice =
    'For long days away from a charger, compare real use between charges. A worn battery can erase the advantage of a bigger cell.';
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'clarify',
    targets: [],
    priority: 'battery',
    practicalAdvice,
    missingDecisionInput: 'candidates',
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    tenant: { ...options().tenant, merchantSlug },
    messages: [user('I am torn between two phones for long shifts.')],
  });
  expect(result?.reply.text).toContain('between charges');
  expect(result?.reply.text).toContain('Which models');
  expect(mock.snapshot).not.toHaveBeenCalled();
  expect(result?.reply.events).toEqual([]);
});
it('keeps an earlier savings preference while coaching a fresh buying decision', async () => {
  const journey = { situation: 'save_first' as const, creditDeclined: false };
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'clarify',
    targets: [],
    missingDecisionInput: 'budget',
    unverifiedRequirements: true,
    requirements: { storage: [256], colors: ['blue'], conditions: ['used'] },
    researchFocus: 'video',
    practicalAdvice: 'Try recording outside to see how quickly it heats up.',
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      ...prior,
      targets: [],
      journey,
      budget: { amount: 300000, currency: 'NGN', exclusive: true },
    },
    messages: [
      user('Which used blue 256GB phone should I get for filming outdoors?'),
    ],
  });
  expect(result?.reply.text).toContain('recording outside');
  expect(result?.state?.coaching?.researchFocus).toBe('video');
  expect(result?.state?.budget).toBeNull();
  const second = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: result?.checkpoint,
    messages: [user('₦400k')],
  });
  expect(mock.plan).toHaveBeenCalledOnce();
  expect(second?.state?.coaching?.researchFocus).toBe('video');
  expect(second?.state?.coaching?.requirements).toEqual({
    storage: [256],
    colors: ['blue'],
    conditions: ['used'],
  });
  expect(second?.state?.coaching?.unverifiedRequirements).toBe(true);
  expect(second?.state?.budget?.amount).toBe(400000);
  mock.plan.mockResolvedValueOnce({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'budget',
    budget: null,
  });
  const repeated = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: second?.checkpoint,
    messages: [user('Is that enough?')],
  });
  expect(repeated?.state?.budget?.amount).toBe(400000);
  expect(repeated?.reply.text).not.toContain('spend');
  await orchestrateShoppingTurn({
    ...options(),
    checkpoint: repeated?.checkpoint,
    messages: [user('iPhone 12 or iPhone 13?')],
  });
  expect(mock.plan.mock.lastCall?.[0].prior.coaching.researchFocus).toBe(
    'video'
  );
  expect(result?.state?.journey).toEqual(journey);
});
it.each([
  'iPhone SE',
  'MacBook Air',
  'Razr',
  'razr',
  'unlistedproduct',
  'ThinkPad Yoga',
])('never presents an unverified %s as general buying guidance', async (model) => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'clarify',
    targets: [],
    missingDecisionInput: 'budget',
    practicalAdvice: `${model} is a good choice for everyday use.`,
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Which phone should I buy?')],
  });
  expect(result?.reply.text).not.toContain(model);
  expect(result?.reply.text).toContain('spend');
});

it.each([
  ['NGN', 'Which phone for filming?', false],
  ['USD', 'Which phone for filming under ₦300k?', false],
  ['NGN', 'Which phone for filming under ₦300k?', true],
] as const)('verifies a proposed %s limit from %s', async (currency, question, valid) => {
  const budget = { amount: 300000, currency, exclusive: true };
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'clarify',
    targets: [],
    missingDecisionInput: 'priority',
    budget,
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user(question)],
  });
  expect(result?.state?.budget).toEqual(valid ? budget : null);
});

it('starts a separate decision without carrying prior coaching or budget', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'clarify',
    targets: [],
    missingDecisionInput: 'use',
    priority: null,
    budget: null,
    continuesDecision: false,
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      ...prior,
      coaching: {
        priority: 'battery',
        researchFocus: 'endurance',
        missingDecisionInput: 'candidates',
      },
      budget: { amount: 300000, currency: 'NGN', exclusive: true },
    },
    messages: [user('Now I need a laptop.')],
  });
  await orchestrateShoppingTurn({
    ...options(),
    checkpoint: result?.checkpoint,
    messages: [user('For school.')],
  });
  const saved = mock.plan.mock.lastCall?.[0].prior;
  expect(saved.targets).toEqual([]);
  expect(saved.budget).toBeNull();
  expect(saved.coaching.priority).toBeNull();
  expect(saved.coaching.researchFocus).toBeUndefined();
});

it.each([
  '256GB-only phone',
  'phone with plenty of storage',
])('retains or flags a proposed capacity for %s', async (choice) => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'clarify',
    targets: [],
    missingDecisionInput: 'budget',
    requirements: { storage: [256] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user(`Which ${choice} should I buy?`)],
  });
  if (choice.startsWith('256'))
    expect(result?.state?.coaching?.requirements?.storage).toEqual([256]);
  else {
    expect(result?.state?.coaching?.pendingAxes).toEqual(['storage']);
    mock.plan.mockResolvedValueOnce({
      ...plan,
      intent: 'clarify',
      targets: [],
      continuesDecision: true,
      missingDecisionInput: 'budget',
      requirements: { storage: [256] },
    });
    const confirmed = await orchestrateShoppingTurn({
      ...options(),
      checkpoint: result?.checkpoint,
      messages: [user('I need 256GB')],
    });
    expect(confirmed?.state?.coaching?.pendingAxes).toBeUndefined();
    expect(confirmed?.state?.coaching?.unverifiedRequirements).toBe(false);
  }
});

it('requests a new amount when an earlier ceiling has been superseded but cannot be verified', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    missingDecisionInput: 'candidates',
    continuesDecision: true,
    budget: { amount: 300000, currency: 'NGN', exclusive: false },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [],
      budget: { amount: 500000, currency: 'NGN', exclusive: false },
      coaching: { priority: 'battery', missingDecisionInput: 'candidates' },
    },
    messages: [user('Actually my budget is three hundred thousand naira.')],
  });
  expect(result?.state?.budget).toBeNull();
  expect(result?.state?.coaching?.missingDecisionInput).toBe('budget');
});

it.each([
  'Any colour is fine.',
  'Any colour is fine 😊',
])('clears explicitly withdrawn coaching requirements for %s', async (correction) => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    missingDecisionInput: 'candidates',
    continuesDecision: true,
    clearRequirements: ['colors'],
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [],
      budget: { amount: 400000, currency: 'NGN', exclusive: false },
      coaching: {
        priority: 'battery',
        requirements: { storage: [256], colors: ['blue'] },
        missingDecisionInput: 'candidates',
      },
    },
    messages: [
      user('Which blue phone should I buy?'),
      { role: 'assistant', content: 'How much would you like to spend?' },
      user('₦400k'),
      { role: 'assistant', content: 'Which models are you deciding between?' },
      user(correction),
    ],
  });
  expect(result?.state?.coaching?.requirements?.storage).toEqual([256]);
  expect(result?.state?.coaching?.requirements?.colors).toBeUndefined();
});

it('does not save a proposed condition the shopper never mentioned', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    missingDecisionInput: 'candidates',
    requirements: { conditions: ['used'] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Which phone for filming?')],
  });
  expect(result?.state?.coaching?.requirements?.conditions).toBeUndefined();
  expect(result?.state?.coaching?.pendingAxes).toEqual(['conditions']);
});

it('keeps private input out of coaching checkpoints', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    missingDecisionInput: 'candidates',
    requirements: { storage: [4922] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Which phone should I buy? OTP 4922.')],
  });
  expect(result?.state?.coaching?.requirements?.storage).toBeUndefined();
});

it.each([
  ['How much did you deposit?', '₦400k', null],
  ['How much was debited?', '₦400k', null],
  ['How much would you like to spend?', '500000', 500000],
  ['How much would you like to spend?', '₦400,000', 400000],
] as const)('validates the conversation behind %s', async (question, answer, amount) => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    missingDecisionInput: 'candidates',
    continuesDecision: true,
    budget: { amount: amount ?? 400000, currency: 'NGN', exclusive: false },
  });
  const { shoppingCheckpoint } = await import('./shopping-checkpoint');
  const checkpoint = await shoppingCheckpoint(
    options().tenant.merchantId
  ).write(
    {
      version: 1,
      targets: [],
      budget: null,
      coaching: { priority: 'battery', missingDecisionInput: 'budget' },
    },
    'How much would you like to spend?'
  );
  const result = await orchestrateShoppingTurn({
    ...options(),
    checkpoint,
    messages: [
      user('Which phone?'),
      { role: 'assistant', content: question },
      user(answer),
    ],
  });
  expect(result?.state?.budget?.amount ?? null).toEqual(amount);
});
it('does not carry an incidental identifier as a budget and accepts a condition correction', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    missingDecisionInput: 'candidates',
    requirements: { storage: [4922] },
    budget: { currency: 'NGN', amount: 4922, exclusive: false },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('QA 4922. I am comparing two phones for battery life.')],
  });
  expect(result?.state?.budget?.amount).not.toBe(4922);
  expect(result?.state?.coaching?.requirements?.storage).toBeUndefined();
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'candidates',
    requirements: { conditions: ['new'] },
  });
  const next = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [],
      budget: null,
      coaching: { priority: 'battery', requirements: { conditions: ['used'] } },
    },
    messages: [user('Actually I want a brand-new phone')],
  });
  expect(next?.state?.coaching?.requirements?.conditions).toEqual(['new']);
});

it('starts an isolated shopping decision after a private conversation', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    missingDecisionInput: 'budget',
    requirements: { conditions: ['used'], colors: ['blue'], storage: [256] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [
      user('My account was charged.'),
      user('Which used blue 256GB phone should I buy for filming?'),
    ],
  });
  expect(result?.state?.coaching?.requirements).toEqual({
    conditions: ['used'],
    colors: ['blue'],
    storage: [256],
  });
});
it('preserves the original privacy boundary for provider eligibility', async () => {
  mock.plan.mockResolvedValue(null);
  const messages = [
    { role: 'assistant' as const, content: 'How much have you paid?' },
    user('₦400k'),
  ];
  await orchestrateShoppingTurn({ ...options(), messages });
  expect(mock.plan.mock.lastCall?.[0].admissionMessages).toEqual(messages);
});
it('clears a confirmed bare limit after subsequent corrections', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    clearBudget: true,
    budget: null,
    missingDecisionInput: 'budget',
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [],
      budget: { amount: 500000, currency: 'NGN', exclusive: false },
      coaching: {
        priority: 'battery',
        requirements: { colors: ['blue'] },
        missingDecisionInput: 'candidates',
      },
    },
    messages: [
      user('Which phone?'),
      { role: 'assistant', content: 'How much would you like to spend?' },
      user('500000'),
      user('Remove my spending limit'),
    ],
  });
  expect(result?.state?.coaching?.missingDecisionInput).toBe('candidates');
  expect(result?.state?.budget).toBeNull();
  expect(result?.state?.coaching?.requirements?.colors).toEqual(['blue']);
});
it('does not orphan checkout replies after the private question is omitted', async () => {
  mock.plan.mockResolvedValue(null);
  await orchestrateShoppingTurn({
    ...options(),
    messages: [
      { role: 'assistant', content: 'What is your checkout username?' },
      user('skits'),
      { role: 'assistant', content: 'Thanks.' },
      user('Which phone should I buy?'),
    ],
  });
  expect(mock.plan.mock.lastCall?.[0].messages).toEqual([
    user('Which phone should I buy?'),
  ]);
});
it('edits constraints even after removing a once-confirmed budget', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    clearRequirements: ['colors'],
    budget: null,
    missingDecisionInput: 'candidates',
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [],
      budget: null,
      coaching: {
        priority: 'battery',
        requirements: { colors: ['blue'] },
        missingDecisionInput: 'candidates',
      },
    },
    messages: [
      user('Which phone?'),
      { role: 'assistant', content: 'How much would you like to spend?' },
      user('₦400k'),
      user('Remove my spending limit'),
      user('Any colour is fine'),
    ],
  });
  expect(result?.state?.coaching?.requirements?.colors).toBeUndefined();
});
it('keeps each consecutive answer attached to its initiating prompt', async () => {
  const messages = [
    { role: 'assistant' as const, content: 'How much have you paid?' },
    user('Let me check.'),
    user('₦400k'),
  ];
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    budget: { amount: 400000, currency: 'NGN', exclusive: false },
    missingDecisionInput: 'candidates',
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [],
      budget: null,
      coaching: { priority: 'battery', missingDecisionInput: 'budget' },
    },
    messages,
  });
  expect(mock.plan.mock.lastCall?.[0].admissionMessages).toEqual(messages);
  expect(result?.state?.budget?.amount).not.toBe(400000);
});

it('keeps consecutive payment fragments outside recovery and coaching', async () => {
  const { publicShoppingScope } = await import('./public-shopping-scope');
  const messages = [user('I just paid'), user('₦400k')];
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    budget: { amount: 400000, currency: 'NGN', exclusive: false },
    missingDecisionInput: 'candidates',
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages,
    checkpoint: await (await import('./shopping-checkpoint'))
      .shoppingCheckpoint(options().tenant.merchantId)
      .write({
        version: 1,
        targets: [],
        budget: null,
        coaching: { priority: 'battery', missingDecisionInput: 'budget' },
      }),
  });
  const input = mock.plan.mock.lastCall?.[0];
  if (!input?.admissionMessages) throw new Error('Missing disclosure context');
  expect
    .soft(publicShoppingScope(input.admissionMessages, input.prior))
    .toBe(false);
  expect(result?.state?.budget).toBeNull();
});
it('cannot turn a private numeric fragment into persistent capacity', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'candidates',
    requirements: { storage: [128] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('My CVV is'), user('128')],
  });
  expect(result?.state?.coaching?.requirements?.storage).toBeUndefined();
});
it('does not retain a private identifier that also names a finish', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'candidates',
    requirements: { colors: ['midnight'] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('My Instagram handle is'), user('midnight')],
  });
  expect(result?.state?.coaching?.requirements?.colors).toBeUndefined();
});
it('marks replaced constraints pending when a restricted turn cannot save new values', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'candidates',
    requirements: { storage: [512] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      budget: null,
      targets: [],
      coaching: {
        priority: 'camera',
        requirements: { storage: [256], colors: ['blue'] },
      },
    },
    messages: [user('Actually I need more space 😊')],
  });
  expect(result?.state?.coaching?.requirements?.storage).toBeUndefined();
  expect(result?.state?.coaching?.pendingAxes).toContain('storage');
  expect(result?.state?.coaching?.requirements?.colors).toEqual(['blue']);
});
it('remembers an unresolved new axis without persisting its private value', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'candidates',
    requirements: { storage: [512] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      budget: null,
      targets: [],
      coaching: { priority: 'camera' },
    },
    messages: [user('Actually I need more space 😊')],
  });
  expect(result?.state?.coaching?.pendingAxes).toContain('storage');
  expect(result?.state?.coaching?.requirements?.storage).toBeUndefined();
});
it('preserves budget provenance across a second answer to the same prompt', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    budget: null,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'candidates',
    requirements: { storage: [256] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      budget: { amount: 500000, currency: 'NGN', exclusive: false },
      targets: [],
      coaching: { priority: 'battery', missingDecisionInput: 'candidates' },
    },
    messages: [
      { role: 'assistant', content: 'How much would you like to spend?' },
      user('500000'),
      user('Actually I need 256GB'),
    ],
  });
  expect(result?.state?.coaching?.requirements?.storage).toEqual([256]);
  expect(result?.state?.budget?.amount).toBe(500000);
});
it('checks an explicit ISO limit using the merchant currency before projection', async () => {
  const budget = { currency: 'USD', amount: 500, exclusive: true };
  mock.plan.mockResolvedValue({
    ...plan,
    budget,
    targets: [],
    intent: 'clarify',
    priority: 'camera',
    missingDecisionInput: 'candidates',
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    tenant: { ...options().tenant, currencyCode: 'USD' },
    messages: [user('Which phone under USD 500 should I buy?')],
  });
  expect(result?.state?.budget).toEqual(budget);
});
it('withdraws an unverified requirement independently of disclosure', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'candidates',
    unverifiedRequirements: false,
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      budget: null,
      targets: [],
      coaching: { priority: 'battery', unverifiedRequirements: true },
    },
    messages: [user('Water resistance no longer matters 😊')],
  });
  expect(result?.state?.coaching?.unverifiedRequirements).toBe(false);
});
it('keeps new mandatory requirements unresolved without retaining private values', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'candidates',
    unverifiedRequirements: true,
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      budget: null,
      targets: [],
      coaching: { priority: 'battery' },
    },
    messages: [user('It must be water resistant 😊')],
  });
  expect(result?.state?.coaching?.unverifiedRequirements).toBe(true);
});
it('never reinterprets a foreign ceiling after projection', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    priority: 'camera',
    missingDecisionInput: 'candidates',
    budget: { amount: 300000, currency: 'NGN', exclusive: true },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Which phone under 300k KES?')],
  });
  expect(result?.state?.budget).toBeNull();
});
it('does not treat foreign account activity as a budget', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    priority: 'camera',
    missingDecisionInput: 'candidates',
    budget: { amount: 500, currency: 'USD', exclusive: true },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    tenant: { ...options().tenant, currencyCode: 'USD' },
    messages: [user('Which phone should I buy? I was overcharged USD 500.')],
  });
  expect(result?.state?.budget?.amount).not.toBe(500);
});
it('binds a subsequent budget answer to the actual clarification', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    continuesDecision: true,
    missingDecisionInput: 'budget',
    requirements: { storage: [512] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      budget: null,
      targets: [],
      coaching: { priority: 'camera', missingDecisionInput: 'candidates' },
    },
    messages: [user('Actually I need more space 😊')],
  });
  expect(result?.state?.coaching?.missingDecisionInput).toBe('budget');
});
it('checks configuration evidence independently of unfamiliar workload prose', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    priority: 'camera',
    missingDecisionInput: 'budget',
    requirements: { colors: ['blue'], storage: [256] },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Which blue 256GB phone should I buy for vlogging?')],
  });
  expect(result?.state?.coaching?.requirements).toMatchObject({
    colors: ['blue'],
    storage: [256],
  });
});
it('trusts the verified catalog comparator over the proposed comparator', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [],
    intent: 'clarify',
    priority: 'battery',
    missingDecisionInput: 'candidates',
    budget: { amount: 300000, currency: 'NGN', exclusive: false },
  });
  const result = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Which phone should I buy under ₦300,000?')],
  });
  expect(result?.state?.budget?.exclusive).toBe(true);
});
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
it('applies withdrawn unverified constraints once before listing products', async () => {
  const catalog = vi
    .spyOn(
      await import('@/app/api/chat/fast-catalog-flow'),
      'tryFastCatalogChat'
    )
    .mockResolvedValueOnce({ text: 'Checked', events: [] });
  try {
    mock.plan.mockResolvedValueOnce({
      ...plan,
      intent: 'discover',
      targets: [],
      budget: null,
      continuesDecision: true,
      unverifiedRequirements: false,
    });
    const result = await orchestrateShoppingTurn({
      ...options(),
      prior: {
        version: 1,
        targets: [],
        coaching: { priority: 'camera', unverifiedRequirements: true },
        budget: null,
      },
      messages: [
        user('Show all phones, that extra requirement no longer matters.'),
      ],
    });
    expect(catalog).toHaveBeenCalledOnce();
    expect(result?.state?.coaching?.unverifiedRequirements).toBe(false);
  } finally {
    catalog.mockRestore();
  }
});
it.each([
  'offline',
  'no-match',
  'cards',
])('keeps a bounded discovery inside the existing decision: %s', async (mode) => {
  const catalog = vi
    .spyOn(
      await import('@/app/api/chat/fast-catalog-flow'),
      'tryFastCatalogChat'
    )
    .mockResolvedValueOnce(
      mode === 'no-match'
        ? null
        : { text: 'Checked', events: [], unavailable: mode === 'offline' }
    );
  try {
    mock.plan.mockResolvedValueOnce({
      ...plan,
      intent: 'discover',
      targets: [],
      budget: null,
      priority: null,
      continuesDecision: true,
    });
    const budget = { amount: 300000, currency: 'NGN', exclusive: true };
    const result = await orchestrateShoppingTurn({
      ...options(),
      prior: {
        version: 1,
        targets: [],
        coaching: { priority: 'battery', researchFocus: 'endurance' },
        budget,
      },
      messages: [user('Show me available phones')],
    });
    expect(catalog).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ continuingBudget: budget })
    );
    expect(result?.state?.budget).toEqual(budget);
    expect(result?.state?.coaching).toMatchObject({
      priority: 'battery',
      researchFocus: 'endurance',
    });
    if (mode === 'offline') expect(result?.reply.unavailable).toBe(true);
    if (mode === 'no-match') expect(result?.reply.unavailable).not.toBe(true);
  } finally {
    catalog.mockRestore();
  }
});
it.each([
  'price',
  'stock',
] as const)('keeps an independent %s request separate from an unfinished shortlist', async (action) => {
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const saved = {
    ...prior,
    targets: [],
    budget: { amount: 300000, currency: 'NGN', exclusive: false },
    coaching: {
      missingDecisionInput: 'candidates' as const,
      priority: 'battery' as const,
      requirements: { storage: [256], conditions: ['used' as const] },
    },
  };
  const text = 'How much is the iPhone 15? This is a separate purchase.';
  const brief = shoppingBrief(
    text,
    'NGN',
    { action, priority: null, subject: null },
    saved
  );
  const result = bindRecoveryDecision(
    {
      intent: 'lookup',
      priority: action,
      budget: null,
      targets: [],
      continuesDecision: false,
    },
    brief,
    saved
  );
  expect(result.continuesDecision).toBe(false);
  expect(result.budget).toBeNull();
  expect(result.targets[0]?.storage).toEqual([]);
});
it('changes only the unconfirmed currency slot while collecting recommendation requirements', async () => {
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const { shoppingProvider } = await import('./shopping-provider');
  const hint = {
    action: 'recommend' as const,
    priority: 'camera' as const,
    subject: null,
  };
  const text = 'Which used blue 256GB phone should I buy under USD 500?';
  const brief = shoppingBrief(text, 'NGN', hint);
  mock.plan.mockResolvedValueOnce(
    bindRecoveryDecision(
      { intent: 'recommend', budget: null, priority: 'camera', targets: [] },
      brief
    )
  );
  const question = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice(hint);
    return orchestrateShoppingTurn({ ...options(), messages: [user(text)] });
  });
  expect(question?.state?.coaching?.missingDecisionInput).toBe('budget');
  if (!question?.checkpoint) throw Error('No receipt');
  const next = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: question.checkpoint,
    messages: [
      { role: 'assistant', content: question.reply.text },
      user('400000'),
    ],
  });
  expect(next?.state).toMatchObject({
    budget: { amount: 400000, currency: 'NGN' },
    coaching: {
      objective: 'recommend',
      priority: 'camera',
      missingDecisionInput: 'candidates',
      requirements: { colors: ['blue'], storage: [256], conditions: ['used'] },
    },
  });
});
it('resumes a separate price question without inheriting an older shortlist', async () => {
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const { shoppingProvider } = await import('./shopping-provider');
  const saved = {
    ...prior,
    targets: [],
    budget: { amount: 300000, currency: 'NGN', exclusive: false },
    coaching: {
      missingDecisionInput: 'candidates' as const,
      priority: 'battery' as const,
      requirements: { storage: [256], conditions: ['used' as const] },
    },
  };
  const text =
    'How much is the iPhone 15 under USD 500? This is a separate purchase.';
  const hint = { action: 'price' as const, priority: null, subject: null };
  const brief = shoppingBrief(text, 'NGN', hint, saved);
  mock.plan.mockResolvedValueOnce(
    bindRecoveryDecision(
      {
        intent: 'lookup',
        priority: 'price',
        budget: null,
        targets: [],
        continuesDecision: false,
      },
      brief,
      saved
    )
  );
  const first = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice(hint);
    return orchestrateShoppingTurn({
      ...options(),
      messages: [user(text)],
      prior: saved,
    });
  });
  expect(first?.state?.coaching?.pendingLookup).toBe('price');
  expect(first?.state?.targets[0]).toMatchObject({
    model: 'iphone 15',
    storage: [],
    conditions: [],
  });
  expect(first?.state?.coaching?.requirements).toBeUndefined();
});
it.each([
  'compare',
  'recommend',
] as const)('resumes both operands of a %s request after correcting the currency', async (action) => {
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const { shoppingProvider } = await import('./shopping-provider');
  const text = 'Compare iPhone 12 128GB and iPhone 15 256GB under USD 500.';
  const hint = { action, priority: 'camera' as const, subject: null };
  const brief = shoppingBrief(text, 'NGN', hint);
  mock.plan.mockResolvedValueOnce(
    bindRecoveryDecision(
      { intent: action, priority: 'camera', budget: null, targets: [] },
      brief
    )
  );
  const first = await shoppingProvider.run(() => {
    shoppingProvider.setAdvice(hint);
    return orchestrateShoppingTurn({ ...options(), messages: [user(text)] });
  });
  expect(first?.state?.targets).toMatchObject([
    { model: 'iphone 12', storage: [128] },
    { model: 'iphone 15', storage: [256] },
  ]);
  if (!first?.checkpoint) throw Error('No receipt');
  const onDecision = vi.fn();
  const next = await orchestrateShoppingTurn({
    ...options(),
    onDecision,
    checkpoint: first.checkpoint,
    messages: [
      { role: 'assistant', content: first.reply.text },
      user('500000'),
    ],
  });
  expect(onDecision).toHaveBeenCalledWith(action);
  expect(mock.plan).toHaveBeenCalledTimes(1);
  expect(mock.snapshot).toHaveBeenCalled();
  expect(next?.state?.budget?.amount).toBe(500000);
  expect(next?.state?.targets).toMatchObject([
    { model: 'iphone 12', storage: [128] },
    { model: 'iphone 15', storage: [256] },
  ]);
});

it('keeps a discovery limit when only displayed products survive the checkpoint', async () => {
  const { advanceCoaching } = await import('./advance-coaching');
  const budget = { amount: 270000, currency: 'NGN', exclusive: true };
  const origin = {
    version: 1 as const,
    targets: [],
    displayed: [
      { model: 'iphone 12', productId: 'aaaaaaaa-1111-4111-8111-bbbbbbbbbbbb' },
    ],
    budget,
  };
  const current = {
    priority: null,
    intent: 'discover' as const,
    targets: [],
    continuesDecision: true,
    budget: null,
  };
  const advance = (
    changes: Partial<typeof current> & { clearBudget?: boolean } = {},
    category: 'phones' | 'laptops' = 'phones'
  ) =>
    advanceCoaching({ ...current, ...changes }, 'candidates', origin, {
      options: {},
      category,
    }).state;
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { shoppingBrief } = await import('./shopping-evidence');
  const brief = shoppingBrief(
    'Show me gaming phones',
    'NGN',
    { action: 'stock', subject: null, priority: 'performance' },
    origin
  );
  const bound = bindRecoveryDecision(current, brief, origin);
  expect(bound.continuesDecision).toBe(true);
  expect(
    advance({ continuesDecision: bound.continuesDecision }).budget
  ).toEqual(budget);
  expect(advance().budget).toEqual(budget);
  expect(advance().displayed).toEqual(origin.displayed);
  expect(advance({ continuesDecision: false }).budget).toBeNull();
  expect(advance({ clearBudget: true }).budget).toBeNull();
  expect(advance({}, 'laptops').budget).toBeNull();
});

it.each([
  [
    'Compare the blue iPhone 13 and the red iPhone 14',
    [{ colors: ['blue'] }, { colors: ['red'] }],
  ],
  [
    'Compare 128GB iPhone 13 and 256GB iPhone 14',
    [{ storage: [128] }, { storage: [256] }],
  ],
  ['Compare iPhone 13 and iPhone 14 both under ₦500,000', [{}, {}]],
  ['Compare iPhone 13 and iPhone 14 each under ₦500,000', [{}, {}]],
] as const)('binds the complete comparison operands for %s', async (text, options) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const brief = shoppingBrief(text, 'NGN', {
    action: 'compare',
    priority: null,
    subject: null,
  });
  expect(brief.models).toEqual(['iphone 13', 'iphone 14']);
  expect(brief.selections).toMatchObject(options);
  if (text.includes('under')) {
    expect(brief.budget).toEqual({
      amount: 500000,
      currency: 'NGN',
      exclusive: true,
    });
    expect(brief.requiresBudgetClarification).toBeFalsy();
  }
});
it.each([
  ['Which laptop should I buy for video editing?', 'laptops', 'performance'],
  ['Recommend a phone for photography under ₦300,000', 'phones', 'camera'],
  ['Can you recommend a phone for my mum?', 'phones', null],
] as const)('uses the goal separately from the catalogued identity for %s', async (text, category, priority) => {
  const { shoppingBrief, advisoryQuestion } = await import(
    './shopping-evidence'
  );
  const { usesMerchantLookup } = await import(
    '@/app/api/chat/recover-merchant-lookup'
  );
  const brief = shoppingBrief(text, 'NGN', {
    action: 'recommend',
    priority,
    subject: null,
    categoryGoal: true,
  });
  expect(brief.category).toBe(category);
  expect(usesMerchantLookup(brief)).toBe(false);
  expect(advisoryQuestion(brief)).toMatchObject({ category, priority });
  expect(JSON.stringify(advisoryQuestion(brief))).not.toMatch(
    /mum|photography|video editing/
  );
  if (text.includes('₦')) expect(brief.budget?.amount).toBe(300000);
});

it.each([
  'nfc',
  'wireless_charging',
] as const)('projects the requested technical topic %s independently of ranking priority', async (topic) => {
  const { advisoryQuestion, shoppingBrief } = await import(
    './shopping-evidence'
  );
  const frame = {
    action: 'technical' as const,
    priority: null,
    subject: null,
    topic,
  };
  const question = advisoryQuestion(
    shoppingBrief(
      'Does the iPhone 13 support this for my midnight project?',
      'NGN',
      frame
    )
  );
  expect(question).toMatchObject({
    action: 'technical',
    topic,
    models: ['Candidate 1'],
  });
  expect(JSON.stringify(question)).not.toMatch(/midnight|iphone/i);
});

it.each([
  ['Do you have iPhone 15 dual SIM?', 'stock'],
  ['How much is the iPhone 15 with eSIM?', 'price'],
  ['Is the Galaxy S24 with a microSD card available?', 'stock'],
] as const)('keeps unverified capability requirements out of offer recovery: %s', async (text, action) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const result = shoppingBrief(text, 'NGN', {
    action,
    priority: null,
    subject: null,
  });
  expect(result.requiresOptionClarification).toBe(true);
});

it.each([
  'Recommend a tablet not under ₦500,000',
  'Recommend a laptop not below ₦500,000',
])('does not turn an excluded ceiling into the opposite budget for %s', async (text) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const brief = shoppingBrief(text, 'NGN', {
    action: 'recommend',
    categoryGoal: true,
    subject: null,
    priority: null,
  });
  expect(brief.budget).toBeUndefined();
  expect(brief.offerLimit).toBeUndefined();
  expect(brief.requiresBudgetClarification).toBe(true);
});

it.each([
  ['Recommend a laptop with 512GB storage for video editing', [512]],
  ['Recommend a 256GB laptop for my work', [256]],
  ['Recommend a laptop for editing. My other phone has 128GB.', []],
  ['Recommend a laptop for backing up my 256GB phone', []],
] as const)('keeps only storage attached to the category for %s', async (text, storage) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const result = shoppingBrief(text, 'NGN', {
    action: 'recommend',
    priority: 'performance',
    subject: null,
    categoryGoal: true,
  });
  expect(result.options.storage).toEqual(storage);
});

it.each([
  ['nfc', 'wireless connectivity'],
  ['wireless_charging', 'battery and charging specifications'],
  ['usb_c', 'ports and connectors'],
] as const)('compiles the verified %s topic into technical research without a planner priority', async (topic, research) => {
  const { shoppingBrief } = await import('./shopping-evidence');
  const { bindRecoveryDecision } = await import('./bind-recovery-decision');
  const { resolveCatalogueAction } = await import('./resolve-shopping-action');
  const { compileResolvedAction } = await import('./compile-resolved-action');
  const text = 'Does the iPhone 13 support this feature?';
  const brief = shoppingBrief(text, 'NGN', {
    action: 'technical',
    priority: null,
    subject: null,
    topic,
  });
  const proposed = bindRecoveryDecision(
    { intent: 'lookup', priority: null, targets: [], budget: null },
    brief
  );
  const { asShoppingOperation } = await import('./as-shopping-operation');
  const resolved = resolveCatalogueAction(
    asShoppingOperation(proposed),
    undefined,
    text,
    'NGN'
  );
  expect(resolved).toBeDefined();
  if (!resolved) throw new Error('missing research operation');
  const intent = compileResolvedAction(resolved.action, resolved.prior, text);
  expect(intent).toMatchObject({ outcome: 'technical', topic: research });
});
