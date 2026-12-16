import { expect, it } from 'vitest';

import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';

const { compileShoppingIntent } = await import('./compile-shopping-intent');
const { executePhoneShopping } = await import('./execute-phone-shopping');
const { mock, user, options } = phoneShoppingFixture;
it('never returns a catalog answer after cancellation', async () => {
  const result = await executePhoneShopping(
    {
      ...options(),
      signal: AbortSignal.abort(),
      messages: [user('iPhone 15 price?')],
    },
    null
  );
  expect(result).toBeNull();
  expect(mock.snapshot).not.toHaveBeenCalled();
});
it('uses the checked listing for a phone query', async () => {
  const result = await executePhoneShopping(
    { ...options(), messages: [user('iPhone 15 price?')] },
    null
  );
  expect(result?.reply.text).toContain('450,000');
});

it.each([
  ['recommend', false, true],
  ['lookup', true, true],
  ['lookup', false, false],
] as const)('protects reasoning time for %s with technical discussion %s', async (intent, technicalDiscussion, cacheOnly) => {
  const message = 'iPhone 15 camera';
  const planned = compileShoppingIntent(
    {
      intent,
      technicalDiscussion,
      priority: 'camera',
      budget: null,
      targets: [
        { model: 'iPhone 15', storage: [], colors: [], conditions: [] },
      ],
    },
    'NGN',
    undefined,
    message
  );
  expect(planned?.topic).toBe('camera specifications');
  await executePhoneShopping(
    { ...options(), deadlineMs: Date.now() + 3000, messages: [user(message)] },
    planned,
    true
  );
  expect(mock.research).toHaveBeenCalledOnce();
  expect(Boolean(mock.research.mock.calls[0]?.[0].cacheOnly)).toBe(cacheOnly);
});
it('preserves a saved pick instead of explaining a substitute listing', async () => {
  const target = {
    model: 'iphone 15',
    storage: [],
    colors: [],
    conditions: [],
  };
  const prior = {
    version: 1 as const,
    targets: [target],
    budget: null,
    productIds: ['33333333-3333-4333-8333-333333333333'],
    suggestion: { index: 0, gb: 256 },
  };
  const planned = compileShoppingIntent(
    {
      intent: 'recommend',
      targets: [{ ...target, reference: 0 }],
      priority: 'storage',
      buyingGoal: { use: 'large_files', preferredGB: 256, explain: true },
      budget: null,
    },
    'NGN',
    prior
  );
  const result = await executePhoneShopping(
    { ...options(), messages: [user('Why that choice?')] },
    planned
  );
  expect(result?.reply.unavailableConfiguration).toBe(true);
  expect(result?.reply.events).toEqual([]);
  expect(result?.state).toEqual(prior);
});
