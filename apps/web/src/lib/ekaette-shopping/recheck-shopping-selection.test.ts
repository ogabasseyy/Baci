import { expect, it } from 'vitest';
import { recheckShoppingSelection } from './recheck-shopping-selection';
import { phoneShoppingFixture } from './run-phone-shopping-history.test-support';

const { mock, user, options } = phoneShoppingFixture;
it.each([
  0, 1,
])('does not serve a cancelled lookup for index %i', async (selectionIndex) => {
  const result = await recheckShoppingSelection({
    ...options(),
    signal: AbortSignal.abort(),
    messages: [user('How much?')],
    plan: {
      intent: 'recheck',
      targets: [],
      selectionIndex,
      budget: null,
      priority: 'price',
    },
    prior: {
      version: 1,
      targets: [
        { model: 'iphone 15', storage: [], conditions: [], colors: [] },
      ],
      budget: null,
    },
  });
  expect(result).toBeNull();
  expect(mock.snapshot).not.toHaveBeenCalled();
});
