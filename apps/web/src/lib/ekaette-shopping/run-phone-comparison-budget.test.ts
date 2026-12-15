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

it('binds an obsolete comparison index to the sole remaining matching model', async () => {
  mock.plan.mockResolvedValueOnce({
    ...plan,
    intent: 'recommend',
    priority: 'storage',
    targets: [{ ...plan.targets[0], reference: 1 }],
  });
  const turn = await runPhoneShoppingTurn({
    ...options(),
    legacyFallback: true,
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget,
    },
    messages: [
      user('Compare iPhone 13 and iPhone 15.'),
      user('Show the second model.'),
      user('Which storage would you recommend for family pictures?'),
    ],
  });
  expect(turn?.state?.targets.map((t) => t.model)).toEqual(['iphone 15']);
  expect(turn?.state?.budget).toEqual(budget);
  expect(turn?.reply.text).not.toContain('iPhone 13');
  expect(turn?.reply.events).toEqual([]);
});

it('does not revive a discarded phone from the transcript during storage advice', async () => {
  const turn = await runPhoneShoppingTurn({
    ...options(),
    decision: {
      admitted: true,
      plan: {
        intent: 'recommend',
        priority: 'storage',
        budget,
        buyingGoal: { use: 'photo_library', preferredGB: 256 },
        targets: [
          { ...plan.targets[0], reference: 0 },
          { ...plan.targets[0], model: 'iPhone 13' },
        ],
      },
    },
    prior: {
      version: 1,
      targets: [{ ...plan.targets[0], model: 'iphone 15' }],
      budget,
    },
    messages: [
      user('Compare iPhone 13 and iPhone 15.'),
      user('Show the second model.'),
      user('Which capacity makes sense for my family?'),
    ],
  });
  expect(turn?.state?.targets.map((t) => t.model)).toEqual(['iphone 15']);
  expect(turn?.state?.budget).toEqual(budget);
  expect(turn?.reply.text).not.toContain('iPhone 13');
});
