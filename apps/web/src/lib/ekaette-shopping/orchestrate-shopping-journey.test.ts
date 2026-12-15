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
  payment({ situation: 'no_credit', creditDeclined: false });
  const first = await ask("I don't want instalments");
  expect(first?.checkpoint).toBeTruthy();
  expect(first?.state?.journey?.creditDeclined).toBe(true);
  mock.plan.mockResolvedValueOnce(plan);
  const phone = await ask('How much is an iPhone 15?', first?.checkpoint);
  expect(phone?.state?.journey?.creditDeclined).toBe(true);
  payment({ situation: 'compare_plans', creditDeclined: false });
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
    creditDeclined: false,
    reopensCredit: true,
  });
  const change = await ask(
    'Actually I am now open to borrowing',
    compare?.checkpoint
  );
  expect(change?.state?.journey?.creditDeclined).toBe(false);
  expect(answer.mock.lastCall?.[1].creditDeclined).toBe(false);
});
