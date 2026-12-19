import './orchestrate-shopping-turn.test-support';
import { expect, it } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, orchestrateShoppingTurn, options, user, plan } =
  shoppingTurnFixture;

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
