import './orchestrate-shopping-turn.test-support';
import { expect, it } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, orchestrateShoppingTurn, options, user, plan, prior } =
  shoppingTurnFixture;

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
