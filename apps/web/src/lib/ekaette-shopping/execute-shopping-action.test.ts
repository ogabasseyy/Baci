import { expect, it, vi } from 'vitest';
import { executeShoppingAction } from './execute-shopping-action';
import { shoppingTurnFixture } from './orchestrate-shopping-turn.test-support';

const execute = vi.hoisted(() => vi.fn());
vi.mock('./execute-phone-shopping', () => ({ executePhoneShopping: execute }));
const { plan, prior, request } = shoppingTurnFixture;
const lookup = {
  ...plan,
  intent: 'lookup' as const,
  priority: 'price' as const,
  targets: [{ ...plan.targets[0], reference: 0 }],
};
it('preserves the previous choice after a failed catalog read', async () => {
  execute.mockResolvedValueOnce({
    reply: { catalogChecked: false, text: 'Could not verify', events: [] },
  });
  const result = await executeShoppingAction(
    request('How much?'),
    lookup,
    true
  );
  expect(result?.state).toBe(prior);
  expect(result?.reply.text).toBe('Could not verify');
});
it('returns a checked result and does not widen a conflicting reference', async () => {
  execute.mockClear().mockResolvedValueOnce({
    reply: { catalogChecked: true, text: 'available', events: [] },
    state: prior,
  });
  expect(
    (await executeShoppingAction(request('How much?'), lookup, true))?.reply
      .text
  ).toBe('available');
  const other = {
    ...lookup,
    targets: [{ ...lookup.targets[0], model: 'iphone 13' }],
  };
  expect(
    (await executeShoppingAction(request('How much?'), other, true))?.reply
      .events
  ).toEqual([]);
  expect(execute).toHaveBeenCalledTimes(1);
});
