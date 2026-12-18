import { expect, it } from 'vitest';
import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';

const { mock, options, plan, user } = phoneShoppingFixture;

it.each([
  'Show me a factory-sealed iPhone 15',
  'Show me an iPhone 15 with no scratches on the corners',
])('withholds stock for a planner-identified requirement in %s', async (request) => {
  mock.plan.mockResolvedValue({ ...plan, unverifiedRequirements: true });
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [user(request)],
  });
  expect(first?.state?.targets[0].unverifiedRequirements).toBe(true);
  expect(first?.reply.events).toEqual([]);
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it.each([
  'Show me an unlocked iPhone 15',
  'Show me a used iPhone 15 with at least 90% battery health',
])('retains the unverified requirement from %s', async (request) => {
  const question = user(request);
  const followUp = user('How much is it?');
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [question],
  });
  expect(first?.state?.targets[0].unverifiedRequirements).toBe(true);
  expect(first?.reply.events).toEqual([]);

  for (const input of [
    { messages: [question, followUp] },
    { prior: first?.state, messages: [followUp] },
  ]) {
    const turn = await runPhoneShoppingTurn({ ...options(), ...input });
    expect(turn?.reply.text).toContain('couldn’t verify');
    expect(turn?.reply.events).toEqual([]);
  }
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it('retains a catalog budget from safe transcript history', async () => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [
      user('Show me an iPhone 15 under ₦400,000'),
      user('How much is it?'),
    ],
  });
  expect(turn?.state?.budget?.amount).toBe(400000);
  expect(turn?.reply.events).toEqual([]);
});

it('uses the saved ceiling when a shopper switches to a named model', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [{ ...plan.targets[0], model: 'galaxy s24' }],
  });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [
      user('Show me an iPhone 15 under ₦400,000'),
      user('Show me Samsung S24 within my budget'),
    ],
  });
  expect(turn?.state?.budget).toEqual({
    amount: 400_000,
    currency: 'NGN',
    exclusive: true,
  });
});

it.each([
  ['Show Galaxy S24', 400_000],
  ['Show Galaxy S24 without a budget', undefined],
] as const)('honors only the available transcript ceiling after %s', async (middle, amount) => {
  const galaxy = { ...plan.targets[0], model: 'galaxy s24' };
  mock.plan.mockResolvedValue({ ...plan, targets: [galaxy] });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: { version: 1, targets: [galaxy], budget: null },
    messages: [
      user('Show phones under ₦400,000'),
      user(middle),
      user('Show it within my budget'),
    ],
  });
  expect(turn?.state?.budget?.amount).toBe(amount);
  if (amount === undefined) expect(turn?.reply.text).toMatch(/maximum budget/i);
});

it.each([
  'Show me a Galaxy S24 not within my budget',
  'Show me a Galaxy S24 not within my budget, which is ₦400,000',
])('defers the request %s without spending shopping quota', async (question) => {
  await expect(
    runPhoneShoppingTurn({
      ...options(),
      prior: {
        version: 1,
        targets: [{ ...plan.targets[0], model: 'iphone 15' }],
        budget: { amount: 400_000, currency: 'NGN', exclusive: false },
      },
      messages: [user(question)],
    })
  ).resolves.toBeNull();
  expect(mock.admit).not.toHaveBeenCalled();
  expect(mock.plan).not.toHaveBeenCalled();
});

it.each([
  'denied',
  'planner unavailable',
])('remembers an unverified requirement when the planner is %s', async (failure) => {
  mock.plan.mockResolvedValueOnce({ ...plan, unverifiedRequirements: true });
  const question = user(
    'Show me an iPhone 15 with no scratches on the corners'
  );
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [question],
  });
  expect(first?.state?.targets[0].unverifiedRequirements).toBe(true);
  if (failure === 'denied') mock.admit.mockResolvedValue('denied');
  else mock.plan.mockResolvedValue(null);

  for (const history of [[question], []]) {
    const turn = await runPhoneShoppingTurn({
      ...options(),
      legacyFallback: true,
      prior: first?.state,
      messages: [...history, user('How much is it?')],
    });
    expect(turn?.reply.text).toContain('couldn’t verify');
    expect(turn?.reply.events).toEqual([]);
    expect(turn?.state?.targets[0].unverifiedRequirements).toBe(true);
  }
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it('keeps the selected budget in the fallback after the transcript is trimmed', async () => {
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('Show me an iPhone 15 under ₦400,000')],
  });
  mock.admit.mockResolvedValue('denied');
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: first?.state,
    messages: [user('How much is it?')],
  });
  expect(turn?.state?.budget?.amount).toBe(400000);
  expect(turn?.reply.events).toEqual([]);
  expect(turn?.reply.text).toContain('₦400,000');
});

it('applies a currency-only reply to the selected phone without sending it to the contact flow', async () => {
  mock.admit.mockResolvedValue('denied');
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget: null,
    },
    messages: [user('₦1,000,000')],
  });
  expect(turn?.state?.budget?.amount).toBe(1_000_000);
  expect(turn?.reply.text).toContain('₦450,000');
});

it('retries a saved phone selection after a failed catalog check', async () => {
  mock.admit.mockResolvedValue('denied');
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget: null,
    },
    messages: [user('Try again')],
  });
  expect(turn?.reply.text).toContain('₦450,000');
  expect(turn?.state?.targets[0].model).toBe('iphone 15');
});

it('lets the general assistant handle a technical question if research is unavailable', async () => {
  mock.admit.mockResolvedValue('denied');
  await expect(
    runPhoneShoppingTurn({
      ...options(),
      legacyFallback: true,
      messages: [user('Can the iPhone 15 charge without a cable?')],
    })
  ).resolves.toBeNull();
  expect(mock.snapshot).not.toHaveBeenCalled();
});

it('does not send accessories or personal details to the shopping planner', async () => {
  for (const message of [
    'Is an iPhone 15 cover available?',
    'My email is shopper@example.invalid',
  ]) {
    await expect(
      runPhoneShoppingTurn({
        ...options(),
        prior: { version: 1, targets: plan.targets, budget: null },
        messages: [user(message)],
      })
    ).resolves.toBeNull();
  }
  expect(mock.plan).not.toHaveBeenCalled();
});

it('honors a clear shopper budget even if the planner proposes a higher amount', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    budget: { currency: 'NGN', amount: 700000, exclusive: true },
  });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user('Can I buy an iPhone 15 under ₦400,000?')],
  });
  expect(turn?.state?.budget?.amount).toBe(400000);
  expect(turn?.reply.events).toEqual([]);
});

it.each([
  'Thanks!',
  'Okay, noted',
  'Who won the match yesterday?',
  'Who played in the new season?',
  'Is the stock market open?',
  'What is a blue whale?',
  'Do they deliver?',
  'Do it now',
  'Does it arrive today?',
])('does not spend the shopping quota on %s after a phone discussion', async (latest) => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    prior: { version: 1, targets: plan.targets, budget: null },
    messages: [user('Show me an iPhone 15'), user(latest)],
  });

  expect(turn).toBeNull();
  expect(mock.admit).not.toHaveBeenCalled();
  expect(mock.plan).not.toHaveBeenCalled();
});

it.each([
  'Why?',
  'Purple please',
  'Why would you pick that one?',
  'Any cheaper ones?',
  'Should I get it?',
  'I want it in blue',
])('allows a short shopping follow-up about the selected phone: %s', async (latest) => {
  await runPhoneShoppingTurn({
    ...options(),
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget: null,
    },
    messages: [user(latest)],
  });

  expect(mock.admit).toHaveBeenCalledTimes(2);
  expect(mock.plan).toHaveBeenCalledOnce();
});
