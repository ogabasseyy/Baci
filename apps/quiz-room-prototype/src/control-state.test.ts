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

it('applies a newer archive moderation revision without replacing newer admission state', () => {
  const base = createEmptyControlState(20, 2);
  const store = new QuizControlStateStore({
    ...base,
    sourceConfirmedAtMs: 10,
    blockedCustomerKeys: ['event:customer'],
  });

  expect(
    store.applySnapshot({
      ...base,
      sourceConfirmedAtMs: 9,
      archiveModeration: {
        eventId: 'event',
        revision: 3,
        blockedAttemptIds: ['archived-attempt'],
        blockedCustomerIds: [],
      },
    })
  ).toBe(true);
  expect(store.isCustomerBlocked('event', 'customer')).toBe(true);
  expect(
    store.isArchivedResultExcluded('event', 'archived-attempt', 'other')
  ).toBe(true);
  expect(store.getSnapshot().sourceConfirmedAtMs).toBe(10);
});
