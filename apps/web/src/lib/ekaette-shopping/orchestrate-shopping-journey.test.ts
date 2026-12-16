import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const { mock, options, user, plan, orchestrateShoppingTurn } =
  shoppingTurnFixture;
const answer = vi.hoisted(() => vi.fn().mockResolvedValue('Guidance'));
vi.mock('./merchant-journey', () => ({ merchantJourney: answer }));
it('retains refusal after history isolation and a new phone until explicit reconsideration', async () => {
  const ask = (content: string, checkpoint?: string) =>
    orchestrateShoppingTurn({
      ...options(),
      messages: [user(content)],
      checkpoint,
    });
  const payment = (journey: object) =>
    mock.plan.mockResolvedValueOnce({
      ...plan,
      intent: 'payment_help',
      targets: [],
      priority: null,
      journey,
    });
  payment({ situation: 'no_credit', creditUpdate: 'unchanged' });
  const first = await ask("I don't want instalments");
  expect(first?.checkpoint).toBeTruthy();
  expect(first?.state?.journey?.creditDeclined).toBe(true);
  mock.plan.mockResolvedValueOnce(plan);
  const phone = await ask('How much is an iPhone 15?', first?.checkpoint);
  expect(phone?.state?.journey?.creditDeclined).toBe(true);
  payment({ situation: 'compare_plans', creditUpdate: 'unchanged' });
  const compare = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: phone?.checkpoint,
    messages: [
      { role: 'assistant', checkoutNameRequested: true, content: 'Name?' },
      user('Ada Example'),
      { role: 'assistant', content: 'Proceed to checkout.' },
      user('What other plans are available?'),
    ],
  });
  expect(mock.plan.mock.lastCall?.[0].messages).toEqual([
    user('What other plans are available?'),
  ]);
  expect(phone?.state?.targets).toHaveLength(1);
  expect(answer.mock.lastCall?.[1].creditDeclined).toBe(true);
  expect(compare?.state?.targets).toEqual(phone?.state?.targets);
  payment({
    situation: 'instalments',
    creditUpdate: 'accept',
  });
  const change = await ask(
    'Actually I am now open to borrowing',
    compare?.checkpoint
  );
  expect(change?.state?.journey?.creditDeclined).toBe(false);
  expect(answer.mock.lastCall?.[1].creditDeclined).toBe(false);
});

it('preserves a savings goal even when the planner misses the accompanying refusal', async () => {
  let checkpoint: string | undefined;
  for (const [content, situation] of [
    ['I refuse credit. Can I save up?', 'save_first'],
    ['Do you offer BNPL though?', 'instalments'],
    ['What plans would you recommend for me?', 'compare_plans'],
  ] as const) {
    mock.plan.mockResolvedValueOnce({
      ...plan,
      intent: 'payment_help',
      targets: [],
      priority: null,
      journey: { situation, creditUpdate: 'unchanged' },
    });
    const result = await orchestrateShoppingTurn({
      ...options(),
      messages: [user(content)],
      checkpoint,
    });
    checkpoint = result?.checkpoint;
    expect(checkpoint).toBeTruthy();
    expect(answer.mock.lastCall?.[1]).toMatchObject({
      situation,
      savingsPreferred: true,
      creditDeclined: false,
    });
  }
});
it('clarifies the topic instead of assuming a phone when only payment context exists', async () => {
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'payment_help',
    targets: [],
    priority: null,
    journey: { situation: 'save_first', creditUpdate: 'unchanged' },
  });
  const saved = await orchestrateShoppingTurn({
    ...options(),
    messages: [user('Can I save up?')],
  });
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'clarify',
    targets: [],
    priority: null,
  });
  const next = await orchestrateShoppingTurn({
    ...options(),
    checkpoint: saved?.checkpoint,
    messages: [user('Which one go better for me?')],
  });
  expect(next?.reply.text).toContain('payment');
  expect(next?.checkpoint).toEqual(saved?.checkpoint);
});
