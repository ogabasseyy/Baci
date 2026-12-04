import { expect, it, vi } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from '../src/control-state';
import { CoordinatorPrivacyStore } from '../src/coordinator-privacy-store';
import { quizPublicLeaderboardAlias } from '../src/crypto';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import { ResultShardEngine } from '../src/result-shard';
import { archivePublicationFixture } from './fixtures/archive-publication-fixture';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));
const { default: worker } = await import('../src/index');

it('applies a post-publication nonwinner suppression on the normal public leaderboard', async ({
  onTestFinished,
}) => {
  const now = Date.now();
  const eventId = 'event';
  const publicationVersion = 'a'.repeat(64);
  const db = new NodeSqliteAdapter();
  onTestFinished(() => db.close());
  const privacy = new CoordinatorPrivacyStore(db);
  const authoritative = createEmptyControlState(now);
  const control = new QuizControlStateStore(
    privacy.mergePrivacyState({
      eventId,
      authoritative,
      updatedAtMs: now,
      suppressedAttemptIds: [],
      deletedCustomerIds: [],
      publishedStatus: 'completed',
      publicationVersion,
    })
  );
  const shard = new ResultShardEngine({
    storage: db,
    controlState: control,
    shardIndex: 0,
  });
  const nonwinner = {
    eventId,
    merchantId: 'm',
    attemptId: 'a701',
    customerId: 'c701',
    userId: 'u701',
    leaderboardUsername: 'Real public name',
    rank: 2,
    score: 9,
    totalQuestions: 10,
    attemptStatus: 'scored' as const,
    submittedAtMs: now,
    totalTimeSeconds: 3,
    hasAward: false,
    retentionExpiresAtMs: now + 60_000,
  };
  shard.materializeResultsBatch(
    {
      publicationVersion,
      eventId,
      merchantId: 'm',
      mode: 'live',
      eventStatus: 'completed',
      publishedAtMs: now,
      endsAtMs: now,
      participantCount: 2,
      retentionExpiresAtMs: now + 60_000,
      top100: [{ ...nonwinner, status: 'scored' }],
    },
    [nonwinner]
  );

  const read = () =>
    archivePublicationFixture.getResult(
      worker,
      '/api/quiz/leaderboard?eventId=event',
      () => shard,
      now
    );
  await expect(read()).resolves.toMatchObject({
    status: 'published',
    entries: [
      { displayName: 'Real public name', rank: 2, isCurrentCustomer: true },
    ],
    currentPlayer: null,
  });

  control.applySnapshot(
    privacy.mergePrivacyState({
      eventId,
      authoritative,
      updatedAtMs: now + 1,
      suppressedAttemptIds: ['a701'],
      deletedCustomerIds: [],
    })
  );
  const alias = await quizPublicLeaderboardAlias(eventId, 'c701');
  await expect(read()).resolves.toMatchObject({
    status: 'published',
    entries: [{ displayName: alias, rank: 2, isCurrentCustomer: true }],
    currentPlayer: null,
  });
});
