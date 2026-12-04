import { createHmac } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { ArchiveAttempt } from '../src/archive-ranking';
import { ArchiveSettlement } from '../src/archive-settlement';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from '../src/control-state';
import { EventCoordinatorEngine } from '../src/coordinator';
import { CoordinatorPrivacyStore } from '../src/coordinator-privacy-store';
import {
  type MaterializeShardsPayload,
  orchestrateMaterializeShards,
} from '../src/materialize-shards-orchestrator';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import {
  type PublishedShardEventMetadata,
  ResultShardEngine,
} from '../src/result-shard';
import { archivePublicationFixture } from './fixtures/archive-publication-fixture';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));
const { default: worker } = await import('../src/index');
const { suppressedAttemptId, deletedCustomerId } = archivePublicationFixture;
it('waits for an empty room, resumes interrupted dual writes, and publishes compact rank 700 on both authenticated GET routes', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  const job = new ArchiveSettlement(db);
  const storage = new Map<string, string>();
  const bucket = {
    async put(key: string, value: string) {
      if (!storage.has(key)) storage.set(key, value);
    },
    async get(key: string) {
      const value = storage.get(key);
      return value === undefined
        ? null
        : { size: Buffer.byteLength(value), text: async () => value };
    },
  };
  const now = Date.now();
  const eventId = 'event';
  const version = 'a'.repeat(64);
  const pinnedRoomIds = [
    `${eventId}:room-0000`,
    `${eventId}:room-0001`,
  ] as const;
  const coordinator = new EventCoordinatorEngine({
    storage: new NodeSqliteAdapter(':memory:'),
    roomClient: { sealRoom: vi.fn() },
  });
  coordinator.freezeExpectedRooms({
    eventId,
    endsAtMs: now,
    expectedRoomIds: [...pinnedRoomIds].reverse(),
    nowMs: now - 1,
  });
  const frozen = await coordinator.getSnapshot(eventId);
  const snapshot = {
    eventId,
    endsAtMs: now,
    persistedCloseAtMs: now,
    sealMode: 'persisted_close' as const,
    expectedRoomIds: frozen.expectedRoomIds,
    manifestChecksumSha256: version,
    allRoomsSealed: false,
  };
  const secret = 'archive-key';
  const makeSeal = (roomId: string, rows: ArchiveAttempt[]) =>
    archivePublicationFixture.makeSeal(
      eventId,
      roomId,
      rows,
      now,
      secret,
      bucket
    );
  const rows = Array.from({ length: 701 }, (_, index) => ({
    attemptId: index === 0 ? suppressedAttemptId : `a${index + 1}`,
    customerId: index === 1 ? deletedCustomerId : `c${index + 1}`,
    userId: `u${index + 1}`,
    merchantId: 'm',
    leaderboardUsername: `Player ${index}`,
    status: 'submitted',
    score: 701 - index,
    elapsedMs: 100,
    submittedAtMs: now,
    blocked: false,
    deleted: false,
    totalQuestions: 701,
  }));
  job.record(await makeSeal(pinnedRoomIds[0], rows));
  const control = new QuizControlStateStore({
    ...createEmptyControlState(now, 1),
    publishedEvents: {
      event: {
        publishedAtMs: now,
        eventStatus: 'completed',
        publicationVersion: 'wrong',
      },
    },
  });
  const shards = new Map<string, ResultShardEngine>();
  const getShard = (name: string) => {
    let shard = shards.get(name);
    if (!shard) {
      shard = new ResultShardEngine({
        storage: new NodeSqliteAdapter(':memory:'),
        controlState: control,
        shardIndex: 0,
      });
      shards.set(name, shard);
    }
    return shard;
  };
  let shouldInterrupt = true;
  let awards = 0;
  let invalidContinuation = true;
  const deps = {
    secret,
    shards: 1,
    read: async (key: string) => {
      const body = storage.get(key);
      if (body === undefined) throw new Error('Missing test archive');
      return body;
    },
    rpc: async (name: string, body: Record<string, unknown>) => {
      const checkpoint = archivePublicationFixture.checkpoint(
        name,
        version,
        eventId
      );
      if (checkpoint) return checkpoint;
      if (name === 'read_quiz_edge_exclusions_v3') {
        expect(body).not.toHaveProperty('p_candidates');
        if (body.p_after_key === null)
          return {
            blockedAttemptIds: [],
            deletedCustomerIds: [],
            blockedCustomerIds: [],
            suppressedAttemptIds: [],
            nextCursor: 'part-two',
          };
        expect(body.p_after_key).toBe('part-two');
        return {
          blockedAttemptIds: ['a700'],
          deletedCustomerIds: [],
          blockedCustomerIds: [],
          suppressedAttemptIds: [],
          nextCursor: null,
        };
      }
      expect(name).toBe('settle_quiz_edge_candidates_v3');
      const candidates = body.p_candidates as ArchiveAttempt[];
      expect(candidates).toHaveLength(500);
      expect(body.p_expected_room_ids).toEqual(pinnedRoomIds);
      const canonicalProof = JSON.stringify([
        eventId,
        version,
        pinnedRoomIds,
        body.p_cursor,
        body.p_exhausted,
        candidates.map((candidate) => [
          candidate.attemptId,
          candidate.customerId,
          candidate.score,
          candidate.elapsedMs,
          candidate.submittedAtMs,
        ]),
      ]);
      expect(body.p_candidate_signature).toBe(
        createHmac('sha256', secret).update(canonicalProof).digest('base64url')
      );
      expect(body.p_cursor).toBe(0);
      if (invalidContinuation) {
        invalidContinuation = false;
        return {
          committed: false,
          excludedAttemptIds: ['a701'],
          nextCursor: 500,
          awardAttemptIds: [],
        };
      }
      awards++;
      return {
        committed: true,
        nextCursor: null,
        excludedAttemptIds: [],
        awardAttemptIds: [suppressedAttemptId],
      };
    },
    materialize: async (payload: MaterializeShardsPayload) => {
      await orchestrateMaterializeShards(payload, {
        shardCount: 1,
        materializeShard: async (name, meta, records) => {
          if (
            shouldInterrupt &&
            name === 'event:shard:0' &&
            records.some((r) => r.attemptId === 'a701')
          ) {
            shouldInterrupt = false;
            throw new Error('Injected interruption');
          }
          getShard(name).materializeResultsBatch(meta, records);
        },
      });
    },
    metadata: async (n: number, meta: PublishedShardEventMetadata) =>
      getShard(`event:shard:${n}`).materializeResultsBatch(meta, []),
    markMaterialized: vi.fn(async (id: string, participantCount: number) => {
      expect(job.committedVersion(id)).toBe(version);
      getShard(`${id}:shard:0`).recordMaterializationProgress(
        id,
        participantCount,
        true,
        now
      );
    }),
  };
  const get = (path: string) =>
    archivePublicationFixture.getResult(worker, path, getShard, now);
  await job.advance(snapshot, deps);
  expect(awards).toBe(0);
  expect(shards.size).toBe(0);
  db.exec(
    'INSERT INTO settlement_archive_metadata(event,metadata) VALUES(?,?)',
    eventId,
    JSON.stringify({ publicationVersion: 'old-version', participantCount: 1 })
  );
  job.record(await makeSeal(pinnedRoomIds[1], []));
  snapshot.allRoomsSealed = true;
  for (let i = 0; i < 90 && shouldInterrupt; i++) {
    try {
      await job.advance(snapshot, deps);
    } catch (e) {
      expect([
        'Invalid candidate continuation',
        'Injected interruption',
      ]).toContain((e as Error).message);
    }
  }
  expect(invalidContinuation).toBe(false);
  expect(shouldInterrupt).toBe(false);
  expect(job.committedVersion(eventId)).toBeNull();
  expect(getShard('attempt-shard:0').getEventIdForAttempt('a701')).toBe(
    eventId
  );
  expect(
    getShard(`${eventId}:shard:0`).getEventIdForAttempt(suppressedAttemptId)
  ).toBe(eventId);
  expect(await get('/api/quiz/attempts/a701/result')).toMatchObject({
    availability: 'pending',
  });
  expect(await get('/api/quiz/leaderboard?eventId=event')).toMatchObject({
    status: 'live_hidden',
  });
  const resumed = new ArchiveSettlement(db);
  for (let i = 0; i < 40 && resumed.pendingEvent(); i++)
    await resumed.advance(snapshot, deps);
  expect(resumed.committedVersion(eventId)).toBe(version);
  expect(deps.markMaterialized).toHaveBeenCalledExactlyOnceWith(eventId, 700);
  expect(
    await archivePublicationFixture.getMaterialization(
      worker,
      eventId,
      getShard
    )
  ).toMatchObject({ materialized: true, nextOffset: 700 });
  const privacy = new CoordinatorPrivacyStore(db);
  const authoritative = createEmptyControlState(now + 1, 2);
  const published = privacy.applyOverlay(eventId, authoritative);
  if (!published) throw new Error('Missing published control state');
  control.applySnapshot(published);
  expect(await get('/api/quiz/attempts/a701/result')).toMatchObject({
    availability: 'final',
    rank: 700,
  });
  expect(await get('/api/quiz/leaderboard?eventId=event')).toMatchObject({
    status: 'published',
    participantCount: 700,
    currentPlayer: { rank: 700 },
    entries: archivePublicationFixture.redactedEntries,
  });
  expect(awards).toBe(1);
  const cancelled = privacy.mergePrivacyState({
    eventId,
    authoritative,
    updatedAtMs: now + 1,
    suppressedAttemptIds: [],
    deletedCustomerIds: [],
    publishedStatus: 'cancelled',
  });
  expect(cancelled.publishedEvents[eventId]).toMatchObject({
    eventStatus: 'cancelled',
    publicationVersion: version,
  });
  expect(control.applySnapshot(cancelled)).toBe(true);
  expect(await get('/api/quiz/attempts/a701/result')).toMatchObject({
    availability: 'unavailable',
    reason: 'event_cancelled',
  });
  db.close();
});
