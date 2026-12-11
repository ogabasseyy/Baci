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

function sampleEventMeta(): PublishedShardEventMetadata {
  return {
    eventId: '11111111-1111-4111-8111-111111111111',
    merchantId: '22222222-2222-4222-8222-222222222222',
    mode: 'test',
    eventStatus: 'completed',
    publishedAtMs: 1_760_000_000_000,
    endsAtMs: 1_759_999_990_000,
    participantCount: 2,
    top100: [],
    retentionExpiresAtMs: 1_760_604_800_000,
  };
}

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

describe('ResultShardEngine read offload', () => {
  it('returns a generic miss outside the requested event and permits matching eventId', async () => {
    const meta = sampleEventMeta();
    const record = sampleRecord(2);
    const controlState = new QuizControlStateStore({
      ...createEmptyControlState(meta.publishedAtMs, 1),
      publishedEvents: {
        [meta.eventId]: {
          publishedAtMs: meta.publishedAtMs,
          eventStatus: 'completed',
        },
      },
    });
    const storage = new NodeSqliteAdapter(':memory:');
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState,
    });
    shard.materializeResultsBatch(meta, [record]);

    await expect(
      shard.getAttemptResult({
        attemptId: record.attemptId,
        callerUserId: record.userId,
        expectedEventId: '99999999-9999-4999-8999-999999999999',
        nowMs: meta.publishedAtMs + 1_000,
      })
    ).resolves.toEqual({
      attemptId: record.attemptId,
      availability: 'unavailable',
      reason: 'not_found',
    });

    const okResult = await shard.getAttemptResult({
      attemptId: record.attemptId,
      callerUserId: record.userId,
      expectedEventId: meta.eventId,
      nowMs: meta.publishedAtMs + 1_000,
    });
    expect(okResult.availability).toBe('final');
    storage.close();
  });

  it('stages records without publishing event metadata when publishMetadata is false', async () => {
    const meta = sampleEventMeta();
    const record = sampleRecord(2);
    const controlState = new QuizControlStateStore({
      ...createEmptyControlState(meta.publishedAtMs, 1),
      publishedEvents: {
        [meta.eventId]: {
          publishedAtMs: meta.publishedAtMs,
          eventStatus: 'completed',
        },
      },
    });
    const storage = new NodeSqliteAdapter(':memory:');
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState,
    });

    shard.materializeResultsBatch(meta, [record], { publishMetadata: false });
    const stagedBoard = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerCustomerId: record.customerId,
      callerUserId: record.userId,
    });
    expect(stagedBoard.status).toBe('live_hidden');

    shard.materializeResultsBatch(meta, [], { publishMetadata: true });
    const publishedBoard = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerCustomerId: record.customerId,
      callerUserId: record.userId,
      callerAuthorizedEventId: meta.eventId,
      nowMs: meta.publishedAtMs + 1000,
    });
    expect(publishedBoard.status).toBe('published');

    // Bearer JWT without event-scoped ticket is rejected for invite-only test events
    await expect(
      shard.getPublishedLeaderboard({
        eventId: meta.eventId,
        callerMerchantId: meta.merchantId,
        callerCustomerId: record.customerId,
        callerUserId: record.userId,
        nowMs: meta.publishedAtMs + 1000,
      })
    ).rejects.toMatchObject({ code: 'QZ031', status: 403 });
    storage.close();
  });

  it('rejects deleted customers before serving the published leaderboard', async () => {
    const meta = sampleEventMeta();
    const record = sampleRecord(2);
    const controlState = new QuizControlStateStore({
      ...createEmptyControlState(meta.publishedAtMs, 1),
      deletedCustomerIds: [record.customerId],
    });
    const storage = new NodeSqliteAdapter(':memory:');
    const shard = new ResultShardEngine({
      shardIndex: 0,
      storage,
      controlState,
    });
    shard.materializeResultsBatch(meta, [record]);

    await expect(
      shard.getPublishedLeaderboard({
        eventId: meta.eventId,
        callerMerchantId: meta.merchantId,
        callerCustomerId: record.customerId,
        callerUserId: record.userId,
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_CUSTOMER_DELETED',
      status: 403,
    });
    storage.close();
  });

  it('enforces retentionExpiresAtMs on published leaderboard reads and purges expired metadata', async () => {
    const record = sampleRecord(1);
    const meta: PublishedShardEventMetadata = {
      ...sampleEventMeta(),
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
    };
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
    shard.materializeResultsBatch(meta, [record], {
      publishMetadata: true,
    });

    const beforeExpiry = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerUserId: record.userId,
      callerAuthorizedEventId: meta.eventId,
      nowMs: meta.retentionExpiresAtMs - 1,
    });
    expect(beforeExpiry.status).toBe('published');
    expect(beforeExpiry.entries).toHaveLength(1);

    const afterExpiry = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerUserId: record.userId,
      nowMs: meta.retentionExpiresAtMs,
    });
    expect(afterExpiry).toEqual({
      status: 'unavailable',
      entries: [],
      currentPlayer: null,
      participantCount: null,
    });
    const afterPurge = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerUserId: record.userId,
      nowMs: meta.retentionExpiresAtMs - 1,
    });
    expect(afterPurge.status).toBe('live_hidden');
    storage.close();
  });

  it('purges published event metadata from attempt shards when getAttemptResult hits retention expiry', async () => {
    const record = sampleRecord(1);
    const meta: PublishedShardEventMetadata = {
      ...sampleEventMeta(),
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
    };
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
      shard.getAttemptResult({
        attemptId: record.attemptId,
        callerUserId: record.userId,
        nowMs: meta.retentionExpiresAtMs,
      })
    ).rejects.toMatchObject({ code: 'QZ004', status: 404 });

    const afterPurge = await shard.getPublishedLeaderboard({
      eventId: meta.eventId,
      callerMerchantId: meta.merchantId,
      callerUserId: record.userId,
      nowMs: meta.retentionExpiresAtMs - 1,
    });
    expect(afterPurge.status).toBe('live_hidden');
    storage.close();
  });
});

it('can check breakdown publication without fetching the winner award', async () => {
  const meta = sampleEventMeta();
  const record = sampleRecord(1);
  const controlState = new QuizControlStateStore(
    createEmptyControlState(meta.publishedAtMs, 1)
  );
  const storage = new NodeSqliteAdapter(':memory:');
  const shard = new ResultShardEngine({ shardIndex: 0, storage, controlState });
  shard.materializeResultsBatch(meta, [record]);
  const reader = {
    attemptId: record.attemptId,
    callerUserId: record.userId,
    expectedEventId: meta.eventId,
    nowMs: meta.publishedAtMs + 1_000,
  };
  await expect(shard.getAttemptResult(reader, false)).resolves.toMatchObject({
    availability: 'pending',
  });
  controlState.applySnapshot({
    ...createEmptyControlState(meta.publishedAtMs, 2),
    publishedEvents: {
      [meta.eventId]: {
        publishedAtMs: meta.publishedAtMs,
        eventStatus: 'completed',
      },
    },
  });
  await expect(
    shard.getAttemptResult({ ...reader, callerUserId: 'other' }, false)
  ).resolves.toMatchObject({ availability: 'unavailable' });
  await expect(shard.getAttemptResult(reader, false)).resolves.toMatchObject({
    availability: 'final',
  });
  expect(shard.getOriginCallCount()).toBe(0);
  storage.close();
});
