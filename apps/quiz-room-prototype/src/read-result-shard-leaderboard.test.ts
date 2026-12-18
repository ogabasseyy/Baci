import { expect, it } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { readResultShardLeaderboard } from './read-result-shard-leaderboard';
import type { PublishedShardEventMetadata } from './result-shard';
import { ResultShardPersistence } from './result-shard-persistence';

it('requires the exact publication marker for staged leaderboard metadata', async ({
  onTestFinished,
}) => {
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  const nowMs = Date.now();
  const eventId = 'event';
  const publicationVersion = 'a'.repeat(64);
  const metadata: PublishedShardEventMetadata = {
    eventId,
    publicationVersion,
    merchantId: 'merchant',
    mode: 'live',
    eventStatus: 'completed',
    endsAtMs: nowMs,
    publishedAtMs: nowMs,
    participantCount: 0,
    retentionExpiresAtMs: nowMs + 60_000,
    top100: [],
  };
  const persistence = new ResultShardPersistence(storage);
  persistence.materializeResultsBatch(metadata, []);
  const read = (version: string) =>
    readResultShardLeaderboard(
      storage,
      persistence,
      new QuizControlStateStore({
        ...createEmptyControlState(nowMs),
        publishedEvents: {
          [eventId]: {
            publicationVersion: version,
            eventStatus: 'completed',
            publishedAtMs: nowMs,
          },
        },
      }),
      { eventId, callerUserId: 'user', nowMs }
    );

  await expect(read('b'.repeat(64))).resolves.toMatchObject({
    status: 'live_hidden',
  });
  await expect(read(publicationVersion)).resolves.toMatchObject({
    status: 'published',
    participantCount: 0,
  });
});
