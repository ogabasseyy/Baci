import { expect, it } from 'vitest';
import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';
import { runPhoneShoppingTurn } from './run-phone-shopping-turn';

const { mock, options, plan, user } = phoneShoppingFixture;
const pair = {
  ...plan,
  intent: 'compare',
  targets: [plan.targets[0], { ...plan.targets[0], model: 'iPhone 13' }],
};
const budget = { amount: 400000, currency: 'NGN', exclusive: false };

it('keeps a verified shared ceiling for both phones and the next recommendation', async () => {
  mock.plan.mockResolvedValueOnce({ ...pair, budget });
  const first = await runPhoneShoppingTurn({
    ...options(),
    messages: [
      user(
        'I have ₦400k. Compare iPhone 15 and iPhone 13 for battery life and photos.'
      ),
    ],
  });
  expect(first?.state?.budget).toEqual(budget);
  expect(first?.reply.events).toEqual([]);
  mock.plan.mockResolvedValueOnce({ ...pair, intent: 'recommend' });
  const follow = await runPhoneShoppingTurn({
    ...options(),
    prior: first?.state,
    messages: [user('Which one would you buy for my budget?')],
  });
  expect(follow?.state?.budget).toEqual(budget);
  expect(follow?.reply.text).not.toContain('maximum budget?');
});

it.each([
  'I have ₦300k.',
  'I paid ₦300k and the quote was ₦400k.',
  'I shoot 4K video.',
])('rejects a planner ceiling without one matching amount in %s', async (prefix) => {
  mock.plan.mockResolvedValueOnce({ ...pair, budget });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    messages: [user(`${prefix} Compare iPhone 15 and iPhone 13.`)],
  });
  expect(turn?.state?.budget).toBeFalsy();
});
