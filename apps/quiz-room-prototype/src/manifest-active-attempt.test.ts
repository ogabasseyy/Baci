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
        manifestFallback: true,
      })
    ).resolves.toMatchObject({
      availability: 'final',
      rank: 7,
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
