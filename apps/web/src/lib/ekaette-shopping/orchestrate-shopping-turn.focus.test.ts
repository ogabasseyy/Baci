import { expect, it, vi } from 'vitest';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

vi.mock('./resolve-focused-phone', () => ({
  resolveFocusedPhone: async () => null,
}));
const { mock, options, orchestrateShoppingTurn, user, recheck, plan, prior } =
  shoppingTurnFixture;
function run(q: string) {
  return orchestrateShoppingTurn({
    ...options(),
    prior,
    messages: [
      user('Show me the iPhone 15.'),
      { role: 'assistant', content: 'Check these options.' },
      user(q),
    ],
  });
}
it('allows service requests after a selected variant disappears', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    intent: 'orders',
    targets: [],
    priority: null,
  });
  const result = await run('Track my order');
  expect(result?.service).toBe('orders');
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it('lets a shopper move to a new phone without reselecting an expired variant', async () => {
  mock.plan.mockResolvedValue({
    ...plan,
    targets: [{ ...plan.targets[0], model: 'iPhone 16' }],
  });
  const result = await run('Show me an iPhone 16 instead');
  expect(result?.state?.targets[0]?.model).toBe('iphone 16');
});
it('does not use a previous configuration as a substitute for a failed recheck', async () => {
  mock.plan.mockResolvedValue(recheck);
  const result = await run('Is it in stock?');
  expect(result?.reply.text).toContain('reopen Options');
  expect(result?.reply.events).toEqual([]);
  expect(mock.snapshot).not.toHaveBeenCalled();
});
