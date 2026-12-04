import { expect, it, vi } from 'vitest';
import type { ArchiveAttempt } from '../src/archive-ranking';
import { ArchiveSettlement } from '../src/archive-settlement';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from '../src/control-state';
import { CoordinatorPrivacyStore } from '../src/coordinator-privacy-store';
import { quizPublicLeaderboardAlias } from '../src/crypto';
import { orchestrateMaterializeShards } from '../src/materialize-shards-orchestrator';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import { ResultShardEngine } from '../src/result-shard';
import { archivePublicationFixture } from './fixtures/archive-publication-fixture';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));
const { default: worker } = await import('../src/index');

it('recovers a lost seal response without publishing stale moderation or completing shards early', async ({
  onTestFinished,
}) => {
  const now = Date.now();
  const eventId = 'event';
  const roomId = 'event:room-0000';
  const version = 'a'.repeat(64);
  const secret = 'archive-key';
  const disqualifiedAttemptId = 'b8400000-0000-4000-8000-000000000700';
  const suppressedAttemptId = 'b8400000-0000-4000-8000-000000000701';
  const racingSuppressionId = 'b8400000-0000-4000-8000-000000000003';
  const deletedCustomerId = 'b8400000-0000-4000-8000-000000000002';
  const db = new NodeSqliteAdapter();
  let job = new ArchiveSettlement(db);
  const privacy = new CoordinatorPrivacyStore(db);
  const authoritative = createEmptyControlState(now);
  const control = new QuizControlStateStore(authoritative);
  const shards = new Map<string, ResultShardEngine>();
  const shardStorage = new Map<string, NodeSqliteAdapter>();
  onTestFinished(() => db.close());
  const getShard = (name: string) => {
    let shard = shards.get(name);
    if (!shard) {
      const storage = new NodeSqliteAdapter();
      onTestFinished(() => storage.close());
      shardStorage.set(name, storage);
      shard = new ResultShardEngine({
        storage,
        controlState: control,
        shardIndex: 0,
      });
      shards.set(name, shard);
    }
    return shard;
  };
  const objects = new Map<string, string>();
  const bucket = {
    async put(key: string, value: string) {
      if (!objects.has(key)) objects.set(key, value);
    },
    async get(key: string) {
      const value = objects.get(key);
      return value === undefined
        ? null
        : { size: Buffer.byteLength(value), text: async () => value };
    },
  };
  const storedUsernames = (attemptId: string) =>
    ['attempt-shard:0', `${eventId}:shard:0`].map(
      (name) =>
        shardStorage
          .get(name)
          ?.exec<{ leaderboard_username: string }>(
            'SELECT leaderboard_username FROM shard_results WHERE attempt_id = ?',
            attemptId
          ).rows[0]?.leaderboard_username
    );
  const moderatedAttempts: Partial<Record<number, string>> = {
    3: racingSuppressionId,
    700: disqualifiedAttemptId,
    701: suppressedAttemptId,
  };
  const rows: ArchiveAttempt[] = Array.from({ length: 701 }, (_, index) => ({
    attemptId: moderatedAttempts[index + 1] ?? `a${index + 1}`,
    customerId: index === 1 ? deletedCustomerId : `c${index + 1}`,
    userId: `u${index + 1}`,
    merchantId: 'm',
    leaderboardUsername: `Player ${index + 1}`,
    status: 'submitted',
    score: 701 - index,
    elapsedMs: 100,
    submittedAtMs: now,
    blocked: false,
    deleted: false,
    totalQuestions: 701,
  }));
  job.record(
    await archivePublicationFixture.makeSeal(
      eventId,
      roomId,
      rows,
      now,
      secret,
      bucket
    )
  );

  const readAs = (player: number, path: string) =>
    archivePublicationFixture.getResult(worker, path, getShard, now, {
      userId: `u${player}`,
      customerId: `c${player}`,
      eventId,
      roomId,
    });
  const leaderboardPath = '/api/quiz/leaderboard?eventId=event';
  const promotedPath = `/api/quiz/attempts/${suppressedAttemptId}/result`;
  const disqualifiedPath = `/api/quiz/attempts/${disqualifiedAttemptId}/result`;
  const refreshControl = () => {
    const snapshot = privacy.applyOverlay(eventId, authoritative);
    if (snapshot) control.applySnapshot(snapshot);
  };
  let privacyRevision = 0;
  const lostSealResponse = new Error('Injected lost seal response');
  let recoveredLostSeal = false;
  const attemptedSeals: number[] = [];
  const materializationMarks: number[] = [];
  const racingAlias = await quizPublicLeaderboardAlias(eventId, 'c3');
  const deps: Parameters<ArchiveSettlement['advance']>[1] = {
    secret,
    shards: 1,
    read: async (key) => {
      const object = objects.get(key);
      if (object === undefined) throw new Error('Missing test archive object');
      return object;
    },
    rpc: async (name, body) => {
      switch (name) {
        case 'get_quiz_edge_reconciliation_status_v2':
          return { archiveMerchantId: 'm', archiveMode: 'live' };
        case 'read_quiz_edge_exclusions_v3':
          return {
            blockedAttemptIds: [],
            blockedCustomerIds: [],
            deletedCustomerIds: [],
            suppressedAttemptIds: [],
            nextCursor: null,
          };
        case 'settle_quiz_edge_candidates_v3':
          return {
            committed: true,
            nextCursor: null,
            awardAttemptIds: ['a1'],
            excludedAttemptIds: [],
          };
        case 'activate_quiz_edge_archive_v3':
          return {
            archivePublicationVersion: version,
            archiveReadyForActivation: true,
          };
        case 'read_quiz_archive_activation_privacy_v3':
          refreshControl();
          expect(job.committedVersion(eventId)).toBeNull();
          await expect(readAs(701, promotedPath)).resolves.toMatchObject({
            availability: 'pending',
          });
          await expect(readAs(701, leaderboardPath)).resolves.toMatchObject({
            status: 'live_hidden',
          });
          if (privacyRevision === 0) {
            await expect(readAs(700, disqualifiedPath)).resolves.toMatchObject({
              availability: 'pending',
            });
            expect(storedUsernames(suppressedAttemptId)).toEqual([
              'Player 701',
              'Player 701',
            ]);
            expect(storedUsernames('a2')).toEqual(['Player 2', 'Player 2']);
          }
          return {
            revision: privacyRevision,
            blockedAttemptIds: [disqualifiedAttemptId],
            blockedCustomerIds: [],
            deletedCustomerIds: [deletedCustomerId],
            suppressedAttemptIds:
              privacyRevision === 0
                ? [suppressedAttemptId]
                : [suppressedAttemptId, racingSuppressionId],
            nextCursor: null,
          };
        case 'seal_quiz_archive_activation_privacy_v3': {
          expect(body).toMatchObject({
            p_event_id: eventId,
            p_publication_version: version,
          });
          const appliedRevision = Number(body.p_applied_revision);
          attemptedSeals.push(appliedRevision);
          expect(materializationMarks).toEqual([]);
          refreshControl();
          expect(job.committedVersion(eventId)).toBeNull();
          await expect(readAs(701, leaderboardPath)).resolves.toMatchObject({
            status: 'live_hidden',
          });
          if (privacyRevision === 0) {
            expect(storedUsernames(racingSuppressionId)).toEqual([
              'Player 3',
              'Player 3',
            ]);
            expect(appliedRevision).toBe(0);
            // The origin committed revision zero, then a new suppression
            // arrived before the worker received the success response.
            privacyRevision = 1;
            throw lostSealResponse;
          }
          if (appliedRevision !== privacyRevision) {
            expect(appliedRevision).toBe(0);
            expect(recoveredLostSeal).toBe(true);
            return { sealed: false, revision: privacyRevision };
          }
          expect(storedUsernames(racingSuppressionId)).toEqual([
            racingAlias,
            racingAlias,
          ]);
          return { sealed: true, revision: privacyRevision };
        }
        default:
          throw new Error(`Unexpected archive RPC ${name}`);
      }
    },
    materialize: async (payload) => {
      await orchestrateMaterializeShards(payload, {
        shardCount: 1,
        materializeShard: async (name, meta, records) => {
          expect(job.committedVersion(eventId)).toBeNull();
          getShard(name).materializeResultsBatch(meta, records);
        },
      });
    },
    metadata: async (index, meta) =>
      getShard(`${eventId}:shard:${index}`).materializeResultsBatch(meta, []),
    markMaterialized: async (id, count) => {
      expect(job.committedVersion(id)).toBe(version);
      materializationMarks.push(count);
      getShard(`${id}:shard:0`).recordMaterializationProgress(
        id,
        count,
        true,
        now
      );
    },
  };

  const snapshot = {
    eventId,
    endsAtMs: now,
    persistedCloseAtMs: now,
    sealMode: 'persisted_close' as const,
    expectedRoomIds: [roomId],
    manifestChecksumSha256: version,
    allRoomsSealed: true,
  };
  for (let step = 0; step < 100 && job.pendingEvent(); step++) {
    try {
      await job.advance(snapshot, deps);
    } catch (error) {
      if (error !== lostSealResponse) throw error;
      expect(recoveredLostSeal).toBe(false);
      recoveredLostSeal = true;
      job = new ArchiveSettlement(db);
    }
    refreshControl();
  }

  expect(recoveredLostSeal).toBe(true);
  expect(attemptedSeals).toEqual([0, 0, 1]);
  expect(materializationMarks).toEqual([700]);
  expect(job.committedVersion(eventId)).toBe(version);
  const suppressedAlias = await quizPublicLeaderboardAlias(eventId, 'c701');
  const deletedAlias = await quizPublicLeaderboardAlias(
    eventId,
    deletedCustomerId
  );
  expect(storedUsernames(suppressedAttemptId)).toEqual([
    suppressedAlias,
    suppressedAlias,
  ]);
  expect(storedUsernames('a2')).toEqual([deletedAlias, deletedAlias]);
  expect(storedUsernames(racingSuppressionId)).toEqual([
    racingAlias,
    racingAlias,
  ]);
  await expect(readAs(701, promotedPath)).resolves.toMatchObject({
    availability: 'final',
    rank: 700,
  });
  await expect(readAs(701, leaderboardPath)).resolves.toMatchObject({
    status: 'published',
    participantCount: 700,
    currentPlayer: { rank: 700 },
  });
  await expect(readAs(700, disqualifiedPath)).resolves.toMatchObject({
    availability: 'unavailable',
  });
});
