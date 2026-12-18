import { describe, expect, it } from 'vitest';
import type { QuizPrivateResultRecord } from './contracts';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import {
  type PublishedShardEventMetadata,
  ResultShardEngine,
} from './result-shard';

function sampleRecord(index: number): QuizPrivateResultRecord {
  return {
    eventId: '11111111-1111-4111-8111-111111111111',
    merchantId: '22222222-2222-4222-8222-222222222222',
    attemptId: `attempt-${index}`,
    userId: `user-${index}`,
    customerId: `customer-${index}`,
    leaderboardUsername: `Player${index}`,
    rank: index,
    score: 10 - index,
    totalQuestions: 10,
    attemptStatus: 'scored',
    submittedAtMs: 1_759_999_900_000 + index * 1000,
    totalTimeSeconds: 20 + index,
    hasAward: index === 1,
    retentionExpiresAtMs: 1_760_604_800_000,
  };
}

function sampleEventMeta(
  record: QuizPrivateResultRecord,
  mode: 'live' | 'test' = 'test'
): PublishedShardEventMetadata {
  return {
    eventId: record.eventId,
    merchantId: record.merchantId,
    mode,
    eventStatus: 'completed',
    publishedAtMs: 1_760_000_000_000,
    endsAtMs: 1_759_999_990_000,
    participantCount: 1,
    top100: [
      {
        attemptId: record.attemptId,
        customerId: record.customerId,
        userId: record.userId,
        leaderboardUsername: record.leaderboardUsername,
        rank: record.rank,
        score: record.score,
        status: record.attemptStatus,
        submittedAtMs: record.submittedAtMs,
        totalTimeSeconds: record.totalTimeSeconds,
      },
    ],
    retentionExpiresAtMs: record.retentionExpiresAtMs,
  };
}

describe('ResultShardEngine', () => {
  it('requires event-scoped ticket for test leaderboards and allows live leaderboards', async () => {
    const record = sampleRecord(1);
    const meta = sampleEventMeta(record, 'test');
    const storage = new NodeSqliteAdapter(':memory:');
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState: new QuizControlStateStore({
        ...createEmptyControlState(meta.publishedAtMs, 1),
        publishedEvents: {
          [meta.eventId]: {
            publishedAtMs: meta.publishedAtMs,
            eventStatus: 'completed',
          },
        },
      }),
    });
    shard.materializeResultsBatch(meta, [record], { publishMetadata: true });

    await expect(
      shard.getPublishedLeaderboard({
        eventId: meta.eventId,
        callerMerchantId: meta.merchantId,
        callerUserId: record.userId,
        nowMs: meta.publishedAtMs + 1_000,
      })
    ).rejects.toMatchObject({ code: 'QZ031', status: 403 });

    const authorized = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerUserId: record.userId,
      callerAuthorizedEventId: meta.eventId,
      nowMs: meta.publishedAtMs + 1_000,
    });
    expect(authorized.status).toBe('published');
    expect(authorized.entries).toHaveLength(1);
    storage.close();
  });

  it('gates getAttemptResult on coordinator commit marker and cancellation status', async () => {
    const record = sampleRecord(2);
    const meta = sampleEventMeta(record, 'live');
    const storage = new NodeSqliteAdapter(':memory:');
    const controlState = new QuizControlStateStore(
      createEmptyControlState(meta.publishedAtMs, 1)
    );
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState,
    });
    shard.materializeResultsBatch(meta, [record], { publishMetadata: true });

    const pending = await shard.getAttemptResult({
      attemptId: record.attemptId,
      callerUserId: record.userId,
      nowMs: meta.publishedAtMs + 1_000,
    });
    expect(pending.availability).toBe('pending');

    controlState.applySnapshot({
      ...createEmptyControlState(meta.publishedAtMs, 2),
      publishedEvents: {
        [meta.eventId]: {
          publishedAtMs: meta.publishedAtMs,
          eventStatus: 'completed',
        },
      },
    });
    const finalRes = await shard.getAttemptResult({
      attemptId: record.attemptId,
      callerUserId: record.userId,
      nowMs: meta.publishedAtMs + 1_000,
    });
    expect(finalRes.availability).toBe('final');

    controlState.applySnapshot({
      ...createEmptyControlState(meta.publishedAtMs, 3),
      publishedEvents: {
        [meta.eventId]: {
          publishedAtMs: meta.publishedAtMs,
          eventStatus: 'cancelled',
        },
      },
    });
    const cancelled = await shard.getAttemptResult({
      attemptId: record.attemptId,
      callerUserId: record.userId,
      nowMs: meta.publishedAtMs + 1_000,
    });
    expect(cancelled).toMatchObject({
      availability: 'unavailable',
      reason: 'event_cancelled',
    });
    storage.close();
  });

  it('expires published metadata on leaderboard reads, attempt reads, and empty-shard alarm sweeps', async () => {
    const record = sampleRecord(1);
    const meta = sampleEventMeta(record, 'live');
    const storage = new NodeSqliteAdapter(':memory:');
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState: new QuizControlStateStore({
        ...createEmptyControlState(meta.publishedAtMs, 1),
        publishedEvents: {
          [meta.eventId]: {
            publishedAtMs: meta.publishedAtMs,
            eventStatus: 'completed',
          },
        },
      }),
    });

    // Leaderboard expiry purges metadata + results
    shard.materializeResultsBatch(meta, [record], { publishMetadata: true });
    const expiredBoard = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerUserId: record.userId,
      nowMs: meta.retentionExpiresAtMs,
    });
    expect(expiredBoard.status).toBe('unavailable');

    // Attempt read expiry purges shard_published_events on attempt shards
    shard.materializeResultsBatch(meta, [record], { publishMetadata: true });
    await expect(
      shard.getAttemptResult({
        attemptId: record.attemptId,
        callerUserId: record.userId,
        nowMs: meta.retentionExpiresAtMs,
      })
    ).rejects.toMatchObject({ code: 'QZ004', status: 404 });

    // Empty attempt shard (metadata only) is purged by purgeExpiredEvents alarm sweep
    shard.materializeResultsBatch(meta, [], { publishMetadata: true });
    expect(shard.purgeExpiredEvents(meta.retentionExpiresAtMs - 1)).toEqual({
      purgedEventIds: [],
      nextRetentionMs: meta.retentionExpiresAtMs,
    });
    expect(shard.purgeExpiredEvents(meta.retentionExpiresAtMs)).toEqual({
      purgedEventIds: [meta.eventId],
      nextRetentionMs: null,
    });
    storage.close();
  });
});

it('hides stale private rows when the new version omits that attempt and rejects late legacy batch updates', async () => {
  const row = sampleRecord(2);
  const meta = sampleEventMeta(row, 'live');
  const version = 'a'.repeat(64);
  const db = new NodeSqliteAdapter(':memory:');
  const shard = new ResultShardEngine({
    shardIndex: 0,
    storage: db,
    controlState: new QuizControlStateStore({
      ...createEmptyControlState(meta.publishedAtMs, 2),
      publishedEvents: {
        [meta.eventId]: {
          eventStatus: 'completed',
          publishedAtMs: meta.publishedAtMs,
          publicationVersion: version,
        },
      },
    }),
  });
  shard.materializeResultsBatch(meta, [row]);
  expect(
    await shard.getAttemptResult({
      attemptId: row.attemptId,
      callerUserId: row.userId,
      nowMs: meta.publishedAtMs,
    })
  ).toMatchObject({ availability: 'pending' });
  expect(
    await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerUserId: row.userId,
      nowMs: meta.publishedAtMs,
    })
  ).toMatchObject({ status: 'live_hidden' });
  shard.materializeResultsBatch(
    { ...meta, publicationVersion: version, top100: [], participantCount: 0 },
    []
  );
  expect(
    await shard.getAttemptResult({
      attemptId: row.attemptId,
      callerUserId: row.userId,
      nowMs: meta.publishedAtMs,
    })
  ).toMatchObject({ availability: 'unavailable' });
  expect(
    await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerUserId: row.userId,
      nowMs: meta.publishedAtMs,
    })
  ).toMatchObject({ status: 'published', currentPlayer: null });
  expect(() =>
    shard.materializeResultsBatch(meta, [row], { publishMetadata: false })
  ).toThrow(/version/i);
  db.close();
});
