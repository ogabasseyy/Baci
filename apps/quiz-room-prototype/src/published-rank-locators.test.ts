import { expect, it } from 'vitest';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { PublishedRankLocators } from './published-rank-locators';

it('backfills published ranges and updates only the matching event and suffix', ({
  onTestFinished,
}) => {
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  storage.exec(
    'CREATE TABLE live_rank_ranges(event_id TEXT, entries_json TEXT)'
  );
  const entry = {
    attemptId: 'published',
    merchantId: 'merchant',
    customerId: 'customer-123',
    userId: 'user',
    leaderboardUsername: 'Player',
    score: 2,
    elapsedMs: 10,
    submittedAtMs: 20,
    attemptStatus: 'submitted' as const,
  };
  storage.exec(
    'INSERT INTO live_rank_ranges VALUES (?, ?)',
    'event',
    JSON.stringify([entry])
  );
  const locators = new PublishedRankLocators(storage);
  locators.initialize();
  locators.initialize();
  expect(locators.bucket('event', '123')).toMatchObject([
    { attempt_id: 'published', score: 2 },
  ]);
  expect(locators.bucket('other', '123')).toEqual([]);

  locators.publish('event', entry.customerId, {
    ...entry,
    score: 3,
    attemptId: 'replacement',
  });
  expect(locators.player('event', entry.customerId)).toMatchObject({
    attempt_id: 'replacement',
    score: 3,
  });
  locators.publish('event', entry.customerId, undefined);
  expect(locators.bucket('event', '123')).toEqual([]);
});
