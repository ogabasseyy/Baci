import { expect, it, vi } from 'vitest';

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

it('leaves room for two failed credentials and a recovery attempt within the route deadline', async () => {
  mock.plan.mockResolvedValue(null);
  await requestShoppingDecision({
    ...options(),
    messages: [user('Compare iPhone 12 and iPhone 13')],
  });
  expect(mock.plan.mock.lastCall?.[0]).toMatchObject({ timeoutMs: 6000 });
  await requestShoppingDecision({
    ...options(),
    deadlineMs: Date.now() + 8000,
    messages: [user('Compare iPhone 12 and iPhone 13')],
  });
  expect(mock.plan.mock.lastCall?.[0].timeoutMs).toBeLessThanOrEqual(3500);
});

it.each([
  'coming',
  'wishes',
] as const)('a seasonal storefront still honours the private transfer decision during %s', async (santaPhase) => {
  const interpreter = await import('./private-interpretation');
  const classify = vi
    .spyOn(interpreter, 'privateAdvice')
    .mockResolvedValue({ action: 'handoff', priority: null, subject: null });
  try {
    const result = await requestShoppingDecision({
      ...options(),
      santaPhase,
      messages: [user('Can I speak to a human please')],
    });
    expect(result.plan?.intent).toBe('handoff');
    expect(classify).toHaveBeenCalledOnce();
    expect(mock.plan).not.toHaveBeenCalled();
  } finally {
    classify.mockRestore();
  }
});
