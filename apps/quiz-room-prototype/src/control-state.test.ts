import { expect, it } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';

it('ignores older source confirmations even when their local heartbeat is newer', () => {
  const base = createEmptyControlState(20, 2);
  const store = new QuizControlStateStore({
    ...base,
    sourceConfirmedAtMs: 10,
    blockedCustomerKeys: ['event:customer'],
  });

  expect(
    store.applySnapshot({
      ...base,
      updatedAtMs: 30,
      sourceConfirmedAtMs: 9,
    })
  ).toBe(false);
  expect(store.isCustomerBlocked('event', 'customer')).toBe(true);

  expect(store.applySnapshot({ ...base, sourceConfirmedAtMs: 11 })).toBe(true);
  expect(store.isCustomerBlocked('event', 'customer')).toBe(false);
});
