import './orchestrate-shopping-turn.test-support';
import { expect, it } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, orchestrateShoppingTurn, options, user, plan } =
  shoppingTurnFixture;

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
