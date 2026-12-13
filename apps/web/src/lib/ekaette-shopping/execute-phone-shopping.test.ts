import { expect, it } from 'vitest';

import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';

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
