import { expect, it } from 'vitest';

import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';

const { requestShoppingDecision } = await import('./request-shopping-decision');
const { mock, options, user } = phoneShoppingFixture;
it.each([
  'cancel',
  'expired',
  'denied',
])('never invokes a provider on %s', async (mode) => {
  if (mode === 'denied') mock.admit.mockResolvedValue('denied');
  const result = await requestShoppingDecision({
    ...options(),
    messages: [user('How much?')],
    ...(mode === 'cancel'
      ? { signal: AbortSignal.abort() }
      : mode === 'expired'
        ? { deadlineMs: 0 }
        : {}),
  });
  expect(result).toEqual({ plan: null, admitted: false });
  expect(mock.plan).not.toHaveBeenCalled();
});
it('returns no decision after cancellation during generation', async () => {
  const controller = new AbortController();
  mock.plan.mockImplementation(() => {
    controller.abort();
    return { intent: 'lookup' };
  });
  const result = await requestShoppingDecision({
    ...options(),
    messages: [user('How much?')],
    signal: controller.signal,
  });
  expect(mock.plan).toHaveBeenCalledOnce();
  expect(result.plan).toBeNull();
});
