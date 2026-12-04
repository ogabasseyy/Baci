import { expect, it, vi } from 'vitest';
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

it('recovers the owned terminal attempt and result without replaying origin reads', async () => {
  const now = Date.now();
  const reader = {
    eventId: 'event',
    userId: 'user',
    customerId: 'customer',
    merchantId: 'merchant',
  };
  const metadata: PublishedShardEventMetadata = {
    eventId: reader.eventId,
    merchantId: reader.merchantId,
    mode: 'live',
    eventStatus: 'completed',
    publicationVersion: 'archive-version',
    endsAtMs: now - 1000,
    publishedAtMs: now - 1,
    retentionExpiresAtMs: now + 60_000,
    participantCount: 7,
    top100: [],
  };
  const attempt: QuizPrivateResultRecord = {
    ...reader,
    attemptId: 'nonwinner',
    leaderboardUsername: 'Player',
    rank: 7,
    score: 4,
    totalQuestions: 5,
    attemptStatus: 'scored',
    submittedAtMs: now - 2000,
    totalTimeSeconds: 25,
    hasAward: false,
    retentionExpiresAtMs: metadata.retentionExpiresAtMs,
  };
  const storage = new NodeSqliteAdapter(':memory:');
  const controlState = new QuizControlStateStore(createEmptyControlState(now));
  const origin = vi.fn();
  const shard = new ResultShardEngine({
    storage,
    controlState,
    shardIndex: 0,
    hooks: {
      recoverExpiredResultFromOrigin: origin,
      fetchWinnerAwardFromOrigin: origin,
    },
  });
  try {
    expect(() => shard.recoverManifestAttempt(reader)).toThrow(
      'Quiz result recovery is pending'
    );
    shard.materializeResultsBatch(metadata, [attempt]);
    expect(() => shard.recoverManifestAttempt(reader)).toThrow(
      'Quiz result recovery is pending'
    );

    controlState.applySnapshot({
      ...createEmptyControlState(now, 2),
      publishedEvents: {
        [reader.eventId]: {
          eventStatus: 'completed',
          publishedAtMs: now,
          publicationVersion: metadata.publicationVersion,
        },
      },
    });
    expect(shard.recoverManifestAttempt(reader)).toMatchObject({
      availability: 'pending_results',
      attemptId: attempt.attemptId,
    });
    expect(
      shard.recoverManifestAttempt({ ...reader, userId: 'other-user' })
    ).toMatchObject({
      availability: 'unavailable',
    });
    await expect(
      shard.getAttemptResult({
        attemptId: attempt.attemptId,
        callerUserId: attempt.userId,
        expectedEventId: attempt.eventId,
        manifestFallback: true,
      })
    ).resolves.toMatchObject({
      availability: 'final',
      rank: 7,
    });
    await expect(
      shard.getAttemptResult({
        attemptId: attempt.attemptId,
        callerUserId: attempt.userId,
        expectedEventId: 'other-event',
        manifestFallback: true,
      })
    ).resolves.toEqual({
      attemptId: attempt.attemptId,
      availability: 'unavailable',
      reason: 'not_found',
    });
    await expect(
      shard.getAttemptResult({
        attemptId: attempt.attemptId,
        callerUserId: 'other-user',
        manifestFallback: true,
      })
    ).resolves.toMatchObject({
      availability: 'unavailable',
      reason: 'not_found',
    });
    await expect(
      shard.getAttemptResult({
        attemptId: 'missing',
        callerUserId: attempt.userId,
        manifestFallback: true,
      })
    ).resolves.toMatchObject({
      availability: 'unavailable',
      reason: 'not_found',
    });
    controlState.applySnapshot({
      ...controlState.getSnapshot(),
      version: 3,
      blockedCustomerKeys: ['event:customer'],
    });
    expect(shard.recoverManifestAttempt(reader)).toMatchObject({
      availability: 'unavailable',
    });
    controlState.applySnapshot({
      ...controlState.getSnapshot(),
      version: 4,
      blockedCustomerKeys: [],
    });
    await expect(
      shard.getAttemptResult({
        attemptId: attempt.attemptId,
        callerUserId: attempt.userId,
        manifestFallback: true,
        nowMs: attempt.retentionExpiresAtMs,
      })
    ).resolves.toMatchObject({
      availability: 'unavailable',
      reason: 'not_found',
    });
    storage.exec(
      'DELETE FROM shard_published_events WHERE event_id = ?',
      reader.eventId
    );
    expect(shard.recoverManifestAttempt(reader)).toMatchObject({
      availability: 'unavailable',
    });
    expect(origin).not.toHaveBeenCalled();
  } finally {
    storage.close();
  }
});

it('hides the excluded cached archive row and recovers its surviving alternate', async ({
  onTestFinished,
}) => {
  const now = Date.now();
  const reader = {
    eventId: 'event',
    userId: 'user',
    customerId: 'customer',
    merchantId: 'merchant',
  };
  const metadata: PublishedShardEventMetadata = {
    eventId: reader.eventId,
    merchantId: reader.merchantId,
    mode: 'live',
    eventStatus: 'completed',
    publicationVersion: 'archive-version',
    endsAtMs: now - 1000,
    publishedAtMs: now - 1,
    retentionExpiresAtMs: now + 60_000,
    participantCount: 102,
    top100: [
      {
        rank: 1,
        attemptId: 'blocked-top-attempt',
        userId: 'blocked-user',
        customerId: 'blocked-customer',
        leaderboardUsername: 'Excluded player',
        score: 5,
        status: 'scored',
        submittedAtMs: now - 2000,
        totalTimeSeconds: 20,
      },
      {
        rank: 2,
        attemptId: 'later-moderated',
        userId: 'another-user',
        customerId: 'another-customer',
        leaderboardUsername: 'Moderated after publication',
        score: 4,
        status: 'scored',
        submittedAtMs: now - 2000,
        totalTimeSeconds: 22,
      },
    ],
  };
  const blocked: QuizPrivateResultRecord = {
    ...reader,
    attemptId: 'blocked',
    leaderboardUsername: 'Player',
    rank: 101,
    score: 4,
    totalQuestions: 5,
    attemptStatus: 'scored',
    submittedAtMs: now - 2000,
    totalTimeSeconds: 25,
    hasAward: false,
    retentionExpiresAtMs: metadata.retentionExpiresAtMs,
  };
  const storage = new NodeSqliteAdapter(':memory:');
  onTestFinished(() => storage.close());
  const published = {
    ...createEmptyControlState(now, 2),
    publishedEvents: {
      [reader.eventId]: {
        eventStatus: 'completed' as const,
        publishedAtMs: now,
        publicationVersion: metadata.publicationVersion,
      },
    },
  };
  const controlState = new QuizControlStateStore(published);
  const shard = new ResultShardEngine({ storage, controlState, shardIndex: 0 });
  shard.materializeResultsBatch(metadata, [
    blocked,
    { ...blocked, attemptId: 'alternate', rank: 102 },
  ]);

  // The archive overlay is fresher than the previously stored overlay even
  // though its upstream origin data predates the shard's.
  const moderation = {
    ...published,
    version: 1,
    archiveModeration: {
      eventId: reader.eventId,
      revision: 2,
      blockedAttemptIds: [blocked.attemptId],
      blockedCustomerIds: ['blocked-customer'],
    },
  };
  controlState.applySnapshot(moderation);
  controlState.applySnapshot({ ...published, version: 3 });
  controlState.applySnapshot({
    ...moderation,
    version: 4,
    archiveModeration: {
      ...moderation.archiveModeration,
      revision: 1,
      blockedAttemptIds: [],
    },
  });

  controlState.applySnapshot({
    ...published,
    version: 5,
    blockedAttemptIds: ['later-moderated'],
  });

  await expect(
    shard.getAttemptResult({
      attemptId: blocked.attemptId,
      callerUserId: reader.userId,
    })
  ).resolves.toMatchObject({
    availability: 'unavailable',
    reason: 'not_found',
  });
  await expect(
    shard.getPublishedLeaderboard({
      eventId: reader.eventId,
      callerUserId: reader.userId,
      callerCustomerId: reader.customerId,
    })
  ).resolves.toMatchObject({
    entries: [],
    currentPlayer: { rank: 102 },
    participantCount: 102,
  });
  expect(shard.recoverManifestAttempt(reader)).toMatchObject({
    availability: 'pending_results',
    attemptId: 'alternate',
  });
});
