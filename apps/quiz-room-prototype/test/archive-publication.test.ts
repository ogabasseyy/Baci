import { createHmac } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { ArchiveAttempt } from '../src/archive-ranking';
import { ArchiveSettlement } from '../src/archive-settlement';
import type { QuizRoomSealManifest } from '../src/contracts';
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
import {
  ARCHIVE_PAGE_SIZE,
  finishRoomArchive,
  initialArchiveProgress,
  writeArchivePart,
} from '../src/room-archive';
import { signBearerJwt } from '../src/ticket';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));
const { default: worker } = await import('../src/index');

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
  // The SQL manifest pins zero-padded room IDs in numeric index order.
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
    expectedRoomIds: frozen.expectedRoomIds,
    manifestChecksumSha256: version,
    allRoomsSealed: false,
  };
  const secret = 'archive-key';
  const makeSeal = async (roomId: string, rows: ArchiveAttempt[]) => {
    const seal: QuizRoomSealManifest = {
      eventId,
      roomId,
      persistedCloseAtMs: now,
      eventStatus: 'completed',
      sealMode: 'persisted_close',
      attemptCount: rows.length,
      answerCount: 0,
      batchIds: [],
      batchCount: 0,
      roomChecksumSha256: 'b'.repeat(64),
      archiveEvent: { mode: 'live', merchantId: 'm' },
    };
    let progress = initialArchiveProgress;
    for (let i = 0; i < rows.length; i += ARCHIVE_PAGE_SIZE)
      progress = await writeArchivePart(
        bucket,
        seal,
        progress,
        rows.slice(i, i + ARCHIVE_PAGE_SIZE)
      );
    return {
      ...seal,
      archive: await finishRoomArchive(bucket, secret, seal, progress),
    };
  };
  const rows = Array.from({ length: 701 }, (_, index) => ({
    attemptId: `a${index + 1}`,
    customerId: `c${index + 1}`,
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
      const candidates = body.p_candidates as ArchiveAttempt[];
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
        excludedAttemptIds: [],
        awardAttemptIds: ['a1'],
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
      expect(job.committedVersion(id)).toBeNull();
      getShard('shard:0').recordMaterializationProgress(
        id,
        participantCount,
        true,
        now
      );
    }),
  };
  const get = async (path: string) => {
    const jwt = await signBearerJwt(
      {
        sub: 'u701',
        customerId: 'c701',
        merchantId: 'm',
        exp: Math.floor(now / 1000) + 3600,
      },
      'jwt-secret'
    );
    const env = {
      QUIZ_JWT_SECRET: 'jwt-secret',
      RESULT_SHARD_COUNT: '1',
      RESULT_SHARD: {
        idFromName: (name: string) => name,
        get: (name: string) => ({
          fetch: async (url: string, init: RequestInit) => {
            const body = JSON.parse(String(init.body));
            return Response.json(
              url.endsWith('/internal/result')
                ? await getShard(name).getAttemptResult(body)
                : await getShard(name).getPublishedLeaderboard(body)
            );
          },
        }),
      },
    };
    const response = await worker.fetch(
      new Request(`https://quiz.test${path}`, {
        headers: { authorization: `Bearer ${jwt}` },
      }),
      env as never
    );
    expect(response.status).toBe(200);
    return response.json();
  };
  await job.advance(snapshot, deps);
  expect(awards).toBe(0);
  expect(shards.size).toBe(0);
  // A cached row for a different publication cannot be reused for this settlement.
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
  expect(await get('/api/quiz/attempts/a701/result')).toMatchObject({
    availability: 'pending',
  });
  expect(await get('/api/quiz/leaderboard?eventId=event')).toMatchObject({
    status: 'live_hidden',
  });
  const resumed = new ArchiveSettlement(db);
  for (let i = 0; i < 10 && resumed.pendingEvent(); i++)
    await resumed.advance(snapshot, deps);
  expect(resumed.committedVersion(eventId)).toBe(version);
  expect(deps.markMaterialized).toHaveBeenCalledExactlyOnceWith(eventId, 700);
  expect(getShard('shard:0').isEventMaterialized(eventId)).toMatchObject({
    materialized: true,
  });
  const privacy = new CoordinatorPrivacyStore(db);
  const authoritative = createEmptyControlState(now + 1, 2);
  const published = privacy.applyOverlay(eventId, authoritative);
  expect(published?.publishedEvents[eventId]).toEqual({
    eventStatus: 'completed',
    publishedAtMs: now,
    publicationVersion: version,
  });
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

it('rolls back exclusion writes from a concurrent stale settlement step', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    const eventId = 'event';
    db.exec(
      'INSERT INTO settlement_archive_job(id,event,state) VALUES(1,?,?)',
      eventId,
      JSON.stringify({ phase: 'exclusions', cursor: 0, awards: [] })
    );
    db.exec(
      'INSERT INTO settlement_archive_seals(room,manifest) VALUES(?,?)',
      'empty',
      JSON.stringify({
        eventStatus: 'completed',
        archiveEvent: { merchantId: 'm', mode: 'live' },
      })
    );
    const snapshot = {
      eventId,
      expectedRoomIds: ['empty'],
      endsAtMs: Date.now(),
      allRoomsSealed: true,
      manifestChecksumSha256: 'a'.repeat(64),
    };
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const page = (blockedAttemptIds: string[]) => ({
      blockedAttemptIds,
      deletedCustomerIds: [],
      blockedCustomerIds: [],
      suppressedAttemptIds: [],
      nextCursor: null,
    });
    const deps = {
      secret: 'key',
      shards: 1,
      read: vi.fn(),
      materialize: vi.fn(),
      metadata: vi.fn(),
      markMaterialized: vi.fn(),
      rpc: vi
        .fn()
        .mockImplementationOnce(async () => {
          await gate;
          return page(['stale']);
        })
        .mockResolvedValueOnce(page(['winner'])),
    };
    const stale = job.advance(snapshot, deps);
    await job.advance(snapshot, deps);
    release();
    await expect(stale).rejects.toThrow('Archive settlement step changed');
    expect(db.exec('SELECT id FROM archive_exclusions').rows).toEqual([
      { id: 'winner' },
    ]);
  } finally {
    db.close();
  }
});

it.each([
  ['exclusions', false],
  ['metadata', false],
  ['exclusions', true],
])('publishes an empty cancellation from %s (cancelled seal: %s)', async (phase, sealedCancelled) => {
  const db = new NodeSqliteAdapter(':memory:');
  const job = new ArchiveSettlement(db);
  let body = '';
  const bucket = {
    async put(_key: string, value: string) {
      body = value;
    },
    async get() {
      return { size: Buffer.byteLength(body), text: async () => body };
    },
  };
  const seal: QuizRoomSealManifest = {
    roomId: 'empty',
    eventId: 'event',
    persistedCloseAtMs: Date.now(),
    eventStatus: sealedCancelled ? 'cancelled' : 'completed',
    sealMode: sealedCancelled ? 'cancelled' : 'scheduled_ends_at',
    attemptCount: 0,
    answerCount: 0,
    batchIds: [],
    batchCount: 0,
    roomChecksumSha256: 'b'.repeat(64),
    archiveEvent: { merchantId: 'm', mode: 'live' },
  };
  job.record({
    ...seal,
    archive: await finishRoomArchive(
      bucket,
      'key',
      seal,
      initialArchiveProgress
    ),
  });
  if (phase === 'metadata') {
    db.exec(
      'UPDATE settlement_archive_job SET state=? WHERE event=?',
      JSON.stringify({ phase, cursor: 1, awards: ['stale'] }),
      seal.eventId
    );
    db.exec(
      'INSERT INTO settlement_archive_metadata(event,metadata) VALUES(?,?)',
      seal.eventId,
      JSON.stringify({
        eventStatus: 'completed',
        publicationVersion: 'a'.repeat(64),
        participantCount: 1,
        top100: [{ leaderboardUsername: 'Must not republish' }],
      })
    );
  }
  const metadata = vi.fn();
  const read = vi.fn(async () => body);
  const materialize = vi.fn();
  const rpc = vi.fn().mockRejectedValue(new Error('Unexpected award request'));
  const snapshot = {
    eventId: 'event',
    expectedRoomIds: ['empty'],
    endsAtMs: seal.persistedCloseAtMs,
    allRoomsSealed: true,
    manifestChecksumSha256: 'a'.repeat(64),
    cancelled: !sealedCancelled,
  };
  const deps = {
    secret: 'key',
    shards: 1,
    read,
    rpc,
    metadata,
    markMaterialized: vi.fn(),
    materialize,
  };
  for (let n = 0; n < 10 && job.pendingEvent(); n++)
    await job.advance(snapshot, deps);
  expect(rpc).not.toHaveBeenCalled();
  expect(job.publishedEvent('event')).toMatchObject({
    eventStatus: 'cancelled',
    publicationVersion: snapshot.manifestChecksumSha256,
  });
  expect(read).not.toHaveBeenCalled();
  expect(materialize).not.toHaveBeenCalled();
  expect(metadata).toHaveBeenCalledExactlyOnceWith(
    0,
    expect.objectContaining({
      eventStatus: 'cancelled',
      participantCount: 0,
      top100: [],
    })
  );
  db.close();
});

it('returns HTTP 202 after eight archived parts and finishes the ninth from the durable cursor', async () => {
  const { QuizRoomDO } = await import('../src/index');
  const seal: QuizRoomSealManifest = {
    roomId: 'r',
    eventId: 'e',
    persistedCloseAtMs: 1,
    eventStatus: 'completed',
    sealMode: 'scheduled_ends_at',
    attemptCount: 9,
    answerCount: 0,
    batchIds: [],
    batchCount: 0,
    roomChecksumSha256: 'a'.repeat(64),
    archiveEvent: { merchantId: 'm', mode: 'live' },
  };
  let progress = initialArchiveProgress;
  const parts = new Map<string, string>();
  const pages = vi.fn(async (cursor: string) => [
    { attemptId: String(Number(cursor) + 1) },
  ]);
  const doWithCheckpoint = () => {
    const room = Object.create(QuizRoomDO.prototype) as InstanceType<
      typeof QuizRoomDO
    >;
    Object.assign(room, {
      env: {
        QUIZ_ARCHIVE_SIGNING_SECRET: 's',
        QUIZ_ARCHIVE_R2: {
          async put(key: string, body: string) {
            if (!parts.has(key)) parts.set(key, body);
          },
          async get(key: string) {
            const value = parts.get(key) ?? '';
            return { size: Buffer.byteLength(value), text: async () => value };
          },
        },
      },
      engine: {
        seal: async () => seal,
        getArchiveProgress: () => progress,
        getSealedArchivePage: pages,
        recordArchiveProgress: (next: typeof progress) => {
          progress = next;
        },
        recordArchiveReceipt: (value: QuizRoomSealManifest['archive']) => {
          seal.archive = value;
        },
      },
    });
    return room;
  };
  const request = () =>
    new Request('https://room.internal/internal/seal', {
      method: 'POST',
      body: JSON.stringify({
        eventId: 'e',
        endsAtMs: 1,
        persistedCloseAtMs: 1,
        mode: 'scheduled_ends_at',
      }),
    });
  const pending = await doWithCheckpoint().fetch(request());
  expect(pending.status).toBe(202);
  expect(await pending.json()).toMatchObject({
    archiveInProgress: true,
    archivedAttemptCount: 8,
    attemptCount: 9,
  });
  const done = await doWithCheckpoint().fetch(request());
  expect(done.status).toBe(200);
  expect(await done.json()).toMatchObject({
    attemptCount: 9,
    archive: { archiveSha256: expect.any(String) },
  });
  expect(pages.mock.calls.map(([cursor]) => cursor)).toEqual([
    '',
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
  ]);
});
