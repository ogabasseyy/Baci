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
