import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PackedMessageWithMetrics } from '../src/batch-packer';
import type { QuizAdmissionTicket, QuizEventConfig } from '../src/contracts';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from '../src/control-state';
import { EventCoordinatorEngine } from '../src/coordinator';
import { quizAnswerKeyHash } from '../src/crypto';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import { QuizRoomEngine } from '../src/room-do';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class MockDurableObject {
    protected readonly ctx: unknown;
    protected readonly env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

const { default: worker } = await import('../src/index');

const COORD_SECRET = 'stage3-ops-coord-secret';

function createStubNamespace(
  handler: (
    idName: string,
    path: string,
    body: unknown,
    opts?: { locationHint?: string }
  ) => unknown
) {
  return {
    idFromName: (name: string) => name,
    get: (id: string, opts?: { locationHint?: string }) => ({
      fetch: async (input: string, init?: RequestInit) => {
        if (opts?.locationHint !== 'weur') {
          throw new Error(
            `Expected locationHint='weur', got ${JSON.stringify(opts)}`
          );
        }
        const url = new URL(input);
        const body =
          typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        const result = handler(id, url.pathname, body, opts);
        return new Response(JSON.stringify(result), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    }),
  };
}

async function makeConfig(
  eventId: string,
  nowMs: number
): Promise<QuizEventConfig> {
  const correctHash = await quizAnswerKeyHash('opt-a');
  const slotId = '00000000-0000-4000-8000-000000000001';
  return {
    eventId,
    merchantId: 'merch-ops-1',
    mode: 'live',
    contractVersion: 2,
    rulesVersion: 'live-v1',
    questionCount: 1,
    timePerQuestionSeconds: 15,
    maxAttempts: 1,
    startsAtMs: nowMs - 5_000,
    endsAtMs: nowMs + 60_000,
    status: 'active',
    retentionPeriodMs: 60_000,
    slots: [
      {
        id: slotId,
        slotIndex: 1,
        active: true,
        variants: [
          {
            id: '10000000-0000-4000-8000-000000000011',
            slotId,
            prompt: '2 + 2 = ?',
            options: [
              { id: 'opt-a', label: '4' },
              { id: 'opt-b', label: '3' },
              { id: 'opt-c', label: '5' },
              { id: 'opt-d', label: '6' },
            ],
            answerKeyHash: correctHash,
            active: true,
          },
        ],
      },
    ],
  };
}

describe('Stage 3 operational hardening', () => {
  it('replays immutable journaled batches verbatim without mutating batchId or payload', async () => {
    const published: PackedMessageWithMetrics[] = [];
    const adapter = new NodeSqliteAdapter(':memory:');
    const nowMs = 1_700_000_010_000;
    const roomId = 'evt-ops-1:room-0000';
    const controlState = new QuizControlStateStore(
      createEmptyControlState(nowMs, 1)
    );
    const engine = new QuizRoomEngine({
      roomId,
      storage: adapter,
      controlState,
      hooks: {
        onPublishBatches: async (messages) => {
          published.push(...messages);
        },
      },
    });
    engine.initialize(await makeConfig('evt-ops-1', nowMs));

    const ticket: QuizAdmissionTicket = {
      userId: 'user-1',
      customerId: 'cust-1',
      merchantId: 'merch-ops-1',
      eventId: 'evt-ops-1',
      roomId,
      deviceHash: 'a'.repeat(64),
      leaderboardUsername: 'OpsPlayer',
      expiresAtMs: nowMs + 60_000,
      admissionId: 'adm-ops-1',
      mode: 'live',
    };

    const started = engine.startAttempt({
      ticket,
      integrityTier: 'strong',
      acceptedRulesVersion: 'live-v1',
      termsAccepted: true,
      startRequestId: 'req-ops-1',
      appVersion: '2.0.0',
      platform: 'ios',
      nowMs,
    });
    const questionId = started.question?.id;
    expect(questionId).toBeTruthy();

    await engine.submitAnswer({
      ticket,
      attemptId: started.attemptId,
      questionId: questionId as string,
      answer: 'opt-a',
      receivedAtMs: nowMs + 1_000,
    });

    const initial = await engine.flushPendingBatches(nowMs + 2_000);
    expect(initial).toHaveLength(1);
    const originalBatch = initial[0];
    if (!originalBatch) {
      throw new Error('Expected initial flushed batch');
    }

    // Empty batchIds array is a safe no-op
    const noopRes = await engine.replayJournaledBatches([]);
    expect(noopRes).toEqual({ replayedCount: 0, batchIds: [] });
    expect(published).toHaveLength(1);

    // Filtered replay publishes the exact same serialized JSON and batchId
    const filteredRes = await engine.replayJournaledBatches([
      originalBatch.message.batchId,
    ]);
    expect(filteredRes).toEqual({
      replayedCount: 1,
      batchIds: [originalBatch.message.batchId],
    });
    expect(published).toHaveLength(2);
    expect(published[1]?.message.batchId).toBe(originalBatch.message.batchId);
    expect(published[1]?.message.seq).toBe(originalBatch.message.seq);
    expect(published[1]?.serializedJson).toBe(originalBatch.serializedJson);
    expect(published[1]?.message.payloadSha256).toBe(
      originalBatch.message.payloadSha256
    );

    // Unfiltered replay replays all journaled batches
    const allRes = await engine.replayJournaledBatches();
    expect(allRes).toEqual({
      replayedCount: 1,
      batchIds: [originalBatch.message.batchId],
    });
    expect(published).toHaveLength(3);
    expect(published[2]?.serializedJson).toBe(originalBatch.serializedJson);

    // Non-existent batchId returns zero replayed
    const missingRes = await engine.replayJournaledBatches(['non-existent']);
    expect(missingRes).toEqual({ replayedCount: 0, batchIds: [] });
    expect(published).toHaveLength(3);

    // Invalid batchIds types and oversized arrays fail with 400 QuizRoomError
    await expect(
      engine.replayJournaledBatches([123, null] as unknown as string[])
    ).rejects.toMatchObject({
      code: 'INVALID_BATCH_IDS',
      status: 400,
    });
    await expect(
      engine.replayJournaledBatches('not-an-array' as unknown as string[])
    ).rejects.toMatchObject({
      code: 'INVALID_BATCH_IDS',
      status: 400,
    });
    await expect(
      engine.replayJournaledBatches(
        Array.from({ length: 201 }, (_, i) => `b-${i}`)
      )
    ).rejects.toMatchObject({
      code: 'INVALID_BATCH_IDS',
      status: 400,
    });

    // Corrupt and incomplete-envelope journal rows are isolated and left unacknowledged
    adapter.exec(
      `INSERT INTO room_batches (batch_id, seq, created_at_ms, payload_json, payload_sha256, byte_length, acknowledged)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'corrupt-batch-1',
      999,
      nowMs,
      '{not-valid-json',
      '0'.repeat(64),
      15,
      0
    );
    adapter.exec(
      `INSERT INTO room_batches (batch_id, seq, created_at_ms, payload_json, payload_sha256, byte_length, acknowledged)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'incomplete-envelope-1',
      1000,
      nowMs,
      JSON.stringify({ batchId: 'incomplete-envelope-1' }),
      '0'.repeat(64),
      37,
      0
    );
    const partialCorruptRes = await engine.replayJournaledBatches();
    expect(partialCorruptRes).toEqual({
      replayedCount: 1,
      batchIds: [originalBatch.message.batchId],
      corruptBatchIds: ['corrupt-batch-1', 'incomplete-envelope-1'],
    });
    expect(published).toHaveLength(4);
    const unackRows = adapter.exec<{ batch_id: string; acknowledged: number }>(
      `SELECT batch_id, acknowledged FROM room_batches WHERE batch_id IN ('corrupt-batch-1', 'incomplete-envelope-1') ORDER BY seq ASC`
    ).rows;
    expect(unackRows).toEqual([
      { batch_id: 'corrupt-batch-1', acknowledged: 0 },
      { batch_id: 'incomplete-envelope-1', acknowledged: 0 },
    ]);

    // Uninitialized / expired room returns empty without throwing
    const freshEngine = new QuizRoomEngine({
      roomId: 'evt-ops-1:room-9999',
      storage: new NodeSqliteAdapter(':memory:'),
      controlState,
    });
    expect(await freshEngine.replayJournaledBatches()).toEqual({
      replayedCount: 0,
      batchIds: [],
    });
  });

  it('enforces coordinator auth and routes /api/quiz/admin/heartbeat', async () => {
    const coordCalls: { id: string; path: string; body: unknown }[] = [];
    const env = {
      QUIZ_TICKET_SECRET: 't-sec',
      QUIZ_JWT_SECRET: 'j-sec',
      QUIZ_INTERNAL_COORDINATOR_SECRET: COORD_SECRET,
      QUIZ_ROOM: createStubNamespace(() => ({ ok: true })),
      LIVE_RANK_INDEX: createStubNamespace(() => ({ ok: true })),
      RESULT_SHARD: createStubNamespace(() => ({ ok: true })),
      EVENT_COORDINATOR: createStubNamespace((id, path, body) => {
        coordCalls.push({ id, path, body });
        const payload = body as { eventId: string; updatedAtMs: number };
        return {
          eventId: payload.eventId,
          updatedAtMs: payload.updatedAtMs,
          frozen: true,
        };
      }),
      DEMO_STATE: createStubNamespace(() => ({ ok: true })),
    };

    const unauthRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/heartbeat', {
        method: 'POST',
        body: JSON.stringify({ eventId: 'evt-hb-1' }),
      }),
      env as never
    );
    expect(unauthRes.status).toBe(401);

    const badReqRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/heartbeat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({ eventId: '   ' }),
      }),
      env as never
    );
    expect(badReqRes.status).toBe(400);

    const ts = 1_760_000_000_000;
    const okRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/heartbeat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({ eventId: 'evt-hb-1', updatedAtMs: ts }),
      }),
      env as never
    );
    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as {
      ok: boolean;
      eventId: string;
      updatedAtMs: number;
    };
    expect(json.ok).toBe(true);
    expect(json.eventId).toBe('evt-hb-1');
    expect(json.updatedAtMs).toBe(ts);
    expect(coordCalls).toEqual([
      {
        id: 'evt-hb-1',
        path: '/internal/control-state/refresh',
        body: { eventId: 'evt-hb-1', updatedAtMs: ts },
      },
    ]);

    // Far-future updatedAtMs is clamped to server time so control state is immediately fresh
    const farFutureTs = Date.now() + 86_400_000;
    const clampedRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/heartbeat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({ eventId: 'evt-hb-1', updatedAtMs: farFutureTs }),
      }),
      env as never
    );
    expect(clampedRes.status).toBe(200);
    const clampedJson = (await clampedRes.json()) as { updatedAtMs: number };
    const afterMs = Date.now();
    expect(clampedJson.updatedAtMs).toBeLessThanOrEqual(afterMs);
    expect(clampedJson.updatedAtMs).toBeLessThan(farFutureTs);
    const freshnessStore = new QuizControlStateStore(
      createEmptyControlState(clampedJson.updatedAtMs, 1)
    );
    expect(freshnessStore.isFresh(afterMs)).toBe(true);
  });

  it('enforces coordinator auth and routes /api/quiz/admin/replay-batches across rooms', async () => {
    const roomCalls: { id: string; path: string; body: unknown }[] = [];
    const env = {
      QUIZ_TICKET_SECRET: 't-sec',
      QUIZ_JWT_SECRET: 'j-sec',
      QUIZ_INTERNAL_COORDINATOR_SECRET: COORD_SECRET,
      QUIZ_ROOM: createStubNamespace((id, path, body) => {
        roomCalls.push({ id, path, body });
        return { replayedCount: 2, batchIds: [`${id}:b1`, `${id}:b2`] };
      }),
      LIVE_RANK_INDEX: createStubNamespace(() => ({ ok: true })),
      RESULT_SHARD: createStubNamespace(() => ({ ok: true })),
      EVENT_COORDINATOR: createStubNamespace(() => ({ ok: true })),
      DEMO_STATE: createStubNamespace(() => ({ ok: true })),
    };

    const unauthRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/replay-batches', {
        method: 'POST',
        body: JSON.stringify({ roomId: 'evt-1:room-0000' }),
      }),
      env as never
    );
    expect(unauthRes.status).toBe(401);

    const badReqRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/replay-batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({ roomIds: [] }),
      }),
      env as never
    );
    expect(badReqRes.status).toBe(400);

    const badBatchTypesRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/replay-batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-1:room-0000'],
          batchIds: [123, null],
        }),
      }),
      env as never
    );
    expect(badBatchTypesRes.status).toBe(400);

    const tooManyBatchIdsRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/replay-batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-1:room-0000'],
          batchIds: Array.from({ length: 201 }, (_, i) => `b-${i}`),
        }),
      }),
      env as never
    );
    expect(tooManyBatchIdsRes.status).toBe(400);

    const tooManyRoomsRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/replay-batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: Array.from({ length: 51 }, (_, i) => `evt-1:room-${i}`),
        }),
      }),
      env as never
    );
    expect(tooManyRoomsRes.status).toBe(400);

    const okRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/replay-batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-1:room-0000', 'evt-1:room-0001'],
          batchIds: ['b-specific'],
        }),
      }),
      env as never
    );
    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as {
      ok: boolean;
      totalReplayed: number;
      rooms: { roomId: string; replayedCount: number; batchIds: string[] }[];
    };
    expect(json.ok).toBe(true);
    expect(json.totalReplayed).toBe(4);
    expect(json.rooms).toHaveLength(2);
    expect(roomCalls).toEqual([
      {
        id: 'evt-1:room-0000',
        path: '/internal/replay-batches',
        body: { batchIds: ['b-specific'] },
      },
      {
        id: 'evt-1:room-0001',
        path: '/internal/replay-batches',
        body: { batchIds: ['b-specific'] },
      },
    ]);

    // Per-room failures are captured without aborting sibling rooms
    const partialEnv = {
      ...env,
      QUIZ_ROOM: {
        idFromName(name: string) {
          return name as unknown as DurableObjectId;
        },
        get(id: DurableObjectId) {
          return {
            async fetch() {
              const roomName = String(id);
              if (roomName === 'evt-1:room-fail') {
                return new Response(JSON.stringify({ error: 'boom' }), {
                  status: 500,
                });
              }
              return new Response(
                JSON.stringify({
                  replayedCount: 1,
                  batchIds: [`${roomName}:b1`],
                }),
                { status: 200 }
              );
            },
          };
        },
      },
    };
    const partialRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/replay-batches', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-1:room-ok', 'evt-1:room-fail'],
        }),
      }),
      partialEnv as never
    );
    expect(partialRes.status).toBe(200);
    const partialJson = (await partialRes.json()) as {
      ok: boolean;
      totalReplayed: number;
      failedRooms: number;
      rooms: {
        roomId: string;
        ok: boolean;
        replayedCount: number;
        status?: number;
      }[];
    };
    expect(partialJson.ok).toBe(false);
    expect(partialJson.totalReplayed).toBe(1);
    expect(partialJson.failedRooms).toBe(1);
    expect(partialJson.rooms).toEqual([
      {
        roomId: 'evt-1:room-ok',
        ok: true,
        replayedCount: 1,
        batchIds: ['evt-1:room-ok:b1'],
      },
      {
        roomId: 'evt-1:room-fail',
        ok: false,
        replayedCount: 0,
        batchIds: [],
        error: 'Failed to replay journaled batches for room evt-1:room-fail',
        status: 500,
      },
    ]);
  });

  it('seeds coordinator control-state before QuizRoomDO /internal/init and defers immutable freeze until rooms succeed', async () => {
    const order: string[] = [];
    const env = {
      QUIZ_TICKET_SECRET: 't-sec',
      QUIZ_JWT_SECRET: 'j-sec',
      QUIZ_INTERNAL_COORDINATOR_SECRET: COORD_SECRET,
      QUIZ_ROOM: createStubNamespace((id, path) => {
        order.push(`room:${id}:${path}`);
        return { ok: true, roomId: id };
      }),
      LIVE_RANK_INDEX: createStubNamespace(() => ({ ok: true })),
      RESULT_SHARD: createStubNamespace(() => ({ ok: true })),
      EVENT_COORDINATOR: createStubNamespace((id, path) => {
        order.push(`coord:${id}:${path}`);
        return path === '/internal/init-rooms/begin'
          ? { ok: true, status: 'reserved', provisioningEpoch: 1 }
          : { ok: true };
      }),
      DEMO_STATE: createStubNamespace(() => ({ ok: true })),
    };

    const config = await makeConfig('evt-order-1', Date.now());
    const res = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-order-1:room-0000', 'evt-order-1:room-0001'],
          config,
        }),
      }),
      env as never
    );
    expect(res.status).toBe(200);
    expect(order).toHaveLength(4);
    expect(order[0]).toBe('coord:evt-order-1:/internal/init-rooms/begin');
    expect(new Set(order.slice(1, 3))).toEqual(
      new Set([
        'room:evt-order-1:room-0000:/internal/init',
        'room:evt-order-1:room-0001:/internal/init',
      ])
    );
    expect(order[3]).toBe('coord:evt-order-1:/internal/init-rooms/commit');
  });

  it('releases provisioning lease and does not commit freeze when a room /internal/init fails', async () => {
    const coordCalls: string[] = [];
    const env = {
      QUIZ_TICKET_SECRET: 't-sec',
      QUIZ_JWT_SECRET: 'j-sec',
      QUIZ_INTERNAL_COORDINATOR_SECRET: COORD_SECRET,
      QUIZ_ROOM: {
        idFromName: (name: string) => name,
        get: (id: string) => ({
          fetch: async () =>
            new Response(
              JSON.stringify(
                id.endsWith('room-0001')
                  ? { error: 'boom' }
                  : { ok: true, roomId: id }
              ),
              {
                status: id.endsWith('room-0001') ? 503 : 200,
                headers: { 'Content-Type': 'application/json' },
              }
            ),
        }),
      },
      LIVE_RANK_INDEX: createStubNamespace(() => ({ ok: true })),
      RESULT_SHARD: createStubNamespace(() => ({ ok: true })),
      EVENT_COORDINATOR: createStubNamespace((id, path) => {
        coordCalls.push(`${id}:${path}`);
        return path === '/internal/init-rooms/begin'
          ? { ok: true, status: 'reserved', provisioningEpoch: 1 }
          : { ok: true };
      }),
      DEMO_STATE: createStubNamespace(() => ({ ok: true })),
    };

    const config = await makeConfig('evt-order-fail', Date.now());
    const res = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-order-fail:room-0000', 'evt-order-fail:room-0001'],
          config,
        }),
      }),
      env as never
    );
    expect(res.status).toBe(503);
    expect(coordCalls).toEqual([
      'evt-order-fail:/internal/init-rooms/begin',
      'evt-order-fail:/internal/init-rooms/release',
    ]);
  });

  it('serializes overlapping conflicting init-rooms requests and rejects post-freeze config drift with 409', async () => {
    const coordStorage = new NodeSqliteAdapter(':memory:');
    const coordinator = new EventCoordinatorEngine({
      storage: coordStorage,
      roomClient: {
        sealRoom: async () => {
          throw new Error('unexpected seal call');
        },
      },
    });
    const roomInits: string[] = [];
    let controlStateAvailableDuringRoomInit = false;
    let releaseFirstRoom: () => void = () => {};
    const firstRoomGate = new Promise<void>((resolve) => {
      releaseFirstRoom = resolve;
    });
    let signalFirstRoomEntered: () => void = () => {};
    const firstRoomEntered = new Promise<void>((resolve) => {
      signalFirstRoomEntered = resolve;
    });
    let holdFirstRoom = true;

    const env = {
      QUIZ_TICKET_SECRET: 't-sec',
      QUIZ_JWT_SECRET: 'j-sec',
      QUIZ_INTERNAL_COORDINATOR_SECRET: COORD_SECRET,
      QUIZ_ROOM: {
        idFromName: (name: string) => name,
        get: (id: string) => ({
          fetch: async () => {
            roomInits.push(id);
            // Verify coordinator control-state is already seeded BEFORE commit
            // (this is the exact lookup that previously 404 -> 503'd).
            const snapshot = coordinator.getControlState('evt-lost-ack');
            if (snapshot !== null) {
              const store = new QuizControlStateStore();
              store.applySnapshot(snapshot);
              store.assertFreshForNewStart(Date.now());
              controlStateAvailableDuringRoomInit = true;
            }
            if (holdFirstRoom) {
              holdFirstRoom = false;
              signalFirstRoomEntered();
              await firstRoomGate;
            }
            return new Response(JSON.stringify({ ok: true, roomId: id }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          },
        }),
      },
      LIVE_RANK_INDEX: createStubNamespace(() => ({ ok: true })),
      RESULT_SHARD: createStubNamespace(() => ({ ok: true })),
      EVENT_COORDINATOR: {
        idFromName: (name: string) => name,
        get: () => ({
          fetch: async (input: string, init?: RequestInit) => {
            const url = new URL(input);
            const body = JSON.parse(String(init?.body ?? '{}'));
            try {
              if (url.pathname === '/internal/init-rooms/begin') {
                return new Response(
                  JSON.stringify({
                    ok: true,
                    ...coordinator.beginInitProvisioning({
                      ...body,
                      nowMs: body.nowMs ?? Date.now(),
                    }),
                  }),
                  { status: 200 }
                );
              }
              if (url.pathname === '/internal/init-rooms/commit') {
                coordinator.commitInitProvisioning(body);
                return new Response(JSON.stringify({ ok: true }), {
                  status: 200,
                });
              }
              if (url.pathname === '/internal/init-rooms/release') {
                coordinator.releaseInitProvisioning(body);
                return new Response(JSON.stringify({ ok: true }), {
                  status: 200,
                });
              }
              return new Response('{}', { status: 404 });
            } catch (err) {
              const status =
                typeof err === 'object' && err !== null && 'status' in err
                  ? Number(err.status)
                  : 500;
              const code =
                typeof err === 'object' && err !== null && 'code' in err
                  ? String(err.code)
                  : 'INTERNAL_ERROR';
              return new Response(
                JSON.stringify({ code, error: String(err) }),
                {
                  status,
                }
              );
            }
          },
        }),
      },
      DEMO_STATE: createStubNamespace(() => ({ ok: true })),
    };

    const configV1 = await makeConfig('evt-lost-ack', Date.now());
    const firstPromise = worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-lost-ack:room-0000'],
          config: configV1,
        }),
      }),
      env as never
    );

    // Deterministically wait until the first request has entered room init
    await firstRoomEntered;
    expect(roomInits).toEqual(['evt-lost-ack:room-0000']);
    expect(controlStateAvailableDuringRoomInit).toBe(true);

    // Overlapping conflicting request must fail fast with 409 QUIZ_PROVISIONING_IN_PROGRESS
    const overlapRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-lost-ack:room-0000'],
          config: { ...configV1, endsAtMs: configV1.endsAtMs + 45_000 },
        }),
      }),
      env as never
    );
    expect(overlapRes.status).toBe(409);
    const overlapJson = (await overlapRes.json()) as { code?: string };
    expect(overlapJson.code).toBe('QUIZ_PROVISIONING_IN_PROGRESS');
    expect(roomInits).toEqual(['evt-lost-ack:room-0000']);

    // Release first request so it commits cleanly
    releaseFirstRoom();
    const firstRes = await firstPromise;
    expect(firstRes.status).toBe(200);
    // Coordinator control-state was seeded atomically during beginInitProvisioning
    expect(coordinator.getControlState('evt-lost-ack')).not.toBeNull();

    // Post-freeze identical replay succeeds idempotently without re-mutating rooms
    roomInits.length = 0;
    const replayRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-lost-ack:room-0000'],
          config: configV1,
        }),
      }),
      env as never
    );
    expect(replayRes.status).toBe(200);
    expect(roomInits).toEqual([]);

    // Post-freeze retry with changed endsAtMs fails fast with 409 before touching rooms
    const conflictRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-lost-ack:room-0000'],
          config: { ...configV1, endsAtMs: configV1.endsAtMs + 30_000 },
        }),
      }),
      env as never
    );
    expect(conflictRes.status).toBe(409);
    expect(roomInits).toEqual([]);

    // Post-freeze retry with same endsAtMs/roomIds but changed rulesVersion fails 409
    const digestConflictRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-lost-ack:room-0000'],
          config: { ...configV1, rulesVersion: 'live-v2' },
        }),
      }),
      env as never
    );
    expect(digestConflictRes.status).toBe(409);
    expect(roomInits).toEqual([]);
  });

  it('rejects legacy digestless freezes, refreshes control state on frozen replays past 60s, and fences stale epochs past lease TTL', async () => {
    const coordStorage = new NodeSqliteAdapter(':memory:');
    const coordinator = new EventCoordinatorEngine({
      storage: coordStorage,
      roomClient: {
        sealRoom: async () => {
          throw new Error('unexpected seal call');
        },
      },
    });
    const baseMs = Date.now();
    const configV1 = await makeConfig('evt-fencing-1', baseMs);
    const configV2 = { ...configV1, endsAtMs: configV1.endsAtMs + 60_000 };

    // 1. Legacy digestless freeze (created via freezeExpectedRooms) must be
    // rejected when beginInitProvisioning presents a configDigest.
    coordinator.freezeExpectedRooms({
      eventId: 'evt-legacy-freeze',
      endsAtMs: configV1.endsAtMs,
      expectedRoomIds: ['evt-legacy-freeze:room-0000'],
    });
    expect(() =>
      coordinator.beginInitProvisioning({
        eventId: 'evt-legacy-freeze',
        endsAtMs: configV1.endsAtMs,
        expectedRoomIds: ['evt-legacy-freeze:room-0000'],
        configDigest: 'a'.repeat(64),
        attemptId: 'att-legacy-1',
        nowMs: baseMs,
      })
    ).toThrow(/already frozen/i);

    // 2. Crossing the lease TTL: attempt 1 gets epoch 1, stalls past TTL;
    // attempt 2 acquires epoch 2 and initializes the room; delayed attempt 1
    // is fenced out with 409 when calling room.initialize with epoch 1.
    const roomStorage = new NodeSqliteAdapter(':memory:');
    const roomControlState = new QuizControlStateStore();
    roomControlState.applySnapshot(createEmptyControlState(baseMs, 1));
    const room = new QuizRoomEngine({
      roomId: 'evt-fencing-1:room-0000',
      storage: roomStorage,
      controlState: roomControlState,
    });

    const attempt1 = coordinator.beginInitProvisioning({
      eventId: 'evt-fencing-1',
      endsAtMs: configV1.endsAtMs,
      expectedRoomIds: ['evt-fencing-1:room-0000'],
      configDigest: '1'.repeat(64),
      attemptId: 'att-1',
      nowMs: baseMs,
      leaseTtlMs: 30_000,
    });
    expect(attempt1).toEqual({ status: 'reserved', provisioningEpoch: 1 });

    // Lease expires at baseMs + 30_000; attempt 2 takes over at baseMs + 31_000
    const attempt2 = coordinator.beginInitProvisioning({
      eventId: 'evt-fencing-1',
      endsAtMs: configV2.endsAtMs,
      expectedRoomIds: ['evt-fencing-1:room-0000'],
      configDigest: '2'.repeat(64),
      attemptId: 'att-2',
      nowMs: baseMs + 31_000,
      leaseTtlMs: 30_000,
    });
    expect(attempt2).toEqual({ status: 'reserved', provisioningEpoch: 2 });

    // Attempt 2 initializes room with epoch 2 and commits
    room.initialize(configV2, 2);
    coordinator.commitInitProvisioning({
      eventId: 'evt-fencing-1',
      endsAtMs: configV2.endsAtMs,
      expectedRoomIds: ['evt-fencing-1:room-0000'],
      configDigest: '2'.repeat(64),
      attemptId: 'att-2',
    });

    // Delayed attempt 1 arrives with epoch 1 (or headerless): fenced out at room level without overwriting configV2
    expect(() => room.initialize(configV1, 1)).toThrow(/stale provisioning/i);
    expect(() => room.initialize(configV1)).toThrow(
      /requires a provisioning epoch/i
    );
    expect(room.getNextAlarmMs()).toBe(configV2.endsAtMs);

    // 3. Frozen idempotent replay after the 60s freshness window refreshes
    // coordinator control-state freshness so assertFreshForNewStart succeeds.
    const replayNowMs = baseMs + 120_000;
    const replay = coordinator.beginInitProvisioning({
      eventId: 'evt-fencing-1',
      endsAtMs: configV2.endsAtMs,
      expectedRoomIds: ['evt-fencing-1:room-0000'],
      configDigest: '2'.repeat(64),
      attemptId: 'att-3',
      nowMs: replayNowMs,
    });
    expect(replay).toEqual({ status: 'already_frozen' });
    const refreshedSnapshot = coordinator.getControlState('evt-fencing-1');
    expect(refreshedSnapshot?.updatedAtMs).toBe(replayNowMs);
    const freshStore = new QuizControlStateStore();
    if (refreshedSnapshot) freshStore.applySnapshot(refreshedSnapshot);
    expect(() =>
      freshStore.assertFreshForNewStart(replayNowMs + 1_000)
    ).not.toThrow();
  });

  it('rejects malformed init-rooms payload before mutating coordinator or rooms', async () => {
    const calls: string[] = [];
    const env = {
      QUIZ_TICKET_SECRET: 't-sec',
      QUIZ_JWT_SECRET: 'j-sec',
      QUIZ_INTERNAL_COORDINATOR_SECRET: COORD_SECRET,
      QUIZ_ROOM: createStubNamespace((id, path) => {
        calls.push(`room:${id}:${path}`);
        return { ok: true };
      }),
      LIVE_RANK_INDEX: createStubNamespace(() => ({ ok: true })),
      RESULT_SHARD: createStubNamespace(() => ({ ok: true })),
      EVENT_COORDINATOR: createStubNamespace((id, path) => {
        calls.push(`coord:${id}:${path}`);
        return path === '/internal/init-rooms/begin'
          ? { ok: true, status: 'reserved', provisioningEpoch: 1 }
          : { ok: true };
      }),
      DEMO_STATE: createStubNamespace(() => ({ ok: true })),
    };

    const res = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: [],
          config: { eventId: 'evt-bad', endsAtMs: Date.now() + 60_000 },
        }),
      }),
      env as never
    );
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);

    const partialConfigRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-partial:room-0000'],
          config: { eventId: 'evt-partial', endsAtMs: Date.now() + 60_000 },
        }),
      }),
      env as never
    );
    expect(partialConfigRes.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('trims and deduplicates roomIds before initializing rooms and freezing coordinator', async () => {
    const initializedRooms: string[] = [];
    let frozenRooms: string[] = [];
    const env = {
      QUIZ_TICKET_SECRET: 't-sec',
      QUIZ_JWT_SECRET: 'j-sec',
      QUIZ_INTERNAL_COORDINATOR_SECRET: COORD_SECRET,
      QUIZ_ROOM: createStubNamespace((id) => {
        initializedRooms.push(id);
        return { ok: true, roomId: id };
      }),
      LIVE_RANK_INDEX: createStubNamespace(() => ({ ok: true })),
      RESULT_SHARD: createStubNamespace(() => ({ ok: true })),
      EVENT_COORDINATOR: createStubNamespace((_id, path, body) => {
        if (path === '/internal/init-rooms/commit') {
          frozenRooms = (body as { expectedRoomIds: string[] }).expectedRoomIds;
        }
        return path === '/internal/init-rooms/begin'
          ? { ok: true, status: 'reserved', provisioningEpoch: 1 }
          : { ok: true };
      }),
      DEMO_STATE: createStubNamespace(() => ({ ok: true })),
    };

    const config = await makeConfig('evt-trim-1', Date.now());
    const res = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: [
            ' evt-trim-1:room-0000 ',
            'evt-trim-1:room-0000',
            'evt-trim-1:room-0001  ',
          ],
          config,
        }),
      }),
      env as never
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { roomCount: number };
    expect(json.roomCount).toBe(2);
    expect(new Set(initializedRooms)).toEqual(
      new Set(['evt-trim-1:room-0000', 'evt-trim-1:room-0001'])
    );
    expect(initializedRooms).toHaveLength(2);
    expect(frozenRooms).toEqual([
      'evt-trim-1:room-0000',
      'evt-trim-1:room-0001',
    ]);
  });

  it('reschedules room alarm when retrying initialize() with updated endsAtMs on same storage', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const controlState = new QuizControlStateStore();
    controlState.applySnapshot(createEmptyControlState(Date.now(), 1));
    const room = new QuizRoomEngine({
      roomId: 'evt-retry:room-0000',
      storage,
      controlState,
    });
    const nowMs = Date.now();
    const initialConfig = await makeConfig('evt-retry', nowMs);

    room.initialize(initialConfig);
    expect(room.getNextAlarmMs()).toBe(initialConfig.endsAtMs);

    const laterEndsAtMs = initialConfig.endsAtMs + 120_000;
    room.initialize({ ...initialConfig, endsAtMs: laterEndsAtMs });
    expect(room.getNextAlarmMs()).toBe(laterEndsAtMs);

    const earlierEndsAtMs = initialConfig.endsAtMs - 15_000;
    room.initialize({ ...initialConfig, endsAtMs: earlierEndsAtMs });
    expect(room.getNextAlarmMs()).toBe(earlierEndsAtMs);

    // Once sealed, re-initializing the room must fail with 409 without mutating config.
    await room.seal(earlierEndsAtMs, 'scheduled_ends_at');
    expect(() =>
      room.initialize({ ...initialConfig, endsAtMs: laterEndsAtMs })
    ).toThrow(/already sealed/i);
  });

  it('rejects conflicting coordinator re-freeze with 409 while allowing idempotent replay', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const coordinator = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: async () => {
          throw new Error('unexpected seal call');
        },
      },
    });
    const endsAtMs = Date.now() + 60_000;

    coordinator.freezeExpectedRooms({
      eventId: 'evt-freeze-conflict',
      endsAtMs,
      expectedRoomIds: ['evt-freeze-conflict:room-0000'],
    });
    // Identical replay is idempotent
    expect(() =>
      coordinator.freezeExpectedRooms({
        eventId: 'evt-freeze-conflict',
        endsAtMs,
        expectedRoomIds: ['evt-freeze-conflict:room-0000'],
      })
    ).not.toThrow();

    // Conflicting room list or endsAtMs throws 409
    expect(() =>
      coordinator.freezeExpectedRooms({
        eventId: 'evt-freeze-conflict',
        endsAtMs: endsAtMs + 10_000,
        expectedRoomIds: ['evt-freeze-conflict:room-0000'],
      })
    ).toThrow(/already frozen/i);
  });

  it('accepts draft status and rejects invariant violations before mutating coordinator', async () => {
    const calls: string[] = [];
    const env = {
      QUIZ_TICKET_SECRET: 't-sec',
      QUIZ_JWT_SECRET: 'j-sec',
      QUIZ_INTERNAL_COORDINATOR_SECRET: COORD_SECRET,
      QUIZ_ROOM: createStubNamespace((id, path) => {
        calls.push(`room:${id}:${path}`);
        return { ok: true, roomId: id };
      }),
      LIVE_RANK_INDEX: createStubNamespace(() => ({ ok: true })),
      RESULT_SHARD: createStubNamespace(() => ({ ok: true })),
      EVENT_COORDINATOR: createStubNamespace((id, path) => {
        calls.push(`coord:${id}:${path}`);
        return path === '/internal/init-rooms/begin'
          ? { ok: true, status: 'reserved', provisioningEpoch: 1 }
          : { ok: true };
      }),
      DEMO_STATE: createStubNamespace(() => ({ ok: true })),
    };

    const baseConfig = await makeConfig('evt-inv-1', Date.now());
    const badTimingRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-inv-1:room-0000'],
          config: { ...baseConfig, endsAtMs: baseConfig.startsAtMs },
        }),
      }),
      env as never
    );
    expect(badTimingRes.status).toBe(400);
    expect(calls).toEqual([]);

    const tooManyRoomsRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: Array.from({ length: 257 }, (_, i) => `evt-inv-1:room-${i}`),
          config: baseConfig,
        }),
      }),
      env as never
    );
    expect(tooManyRoomsRes.status).toBe(400);
    expect(calls).toEqual([]);

    const crossEventRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['other-event:room-0000'],
          config: baseConfig,
        }),
      }),
      env as never
    );
    expect(crossEventRes.status).toBe(400);
    expect(calls).toEqual([]);

    const draftRes = await worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify({
          roomIds: ['evt-inv-1:room-0000'],
          config: { ...baseConfig, status: 'draft' },
        }),
      }),
      env as never
    );
    expect(draftRes.status).toBe(200);
  });

  it('configures a dead-letter queue on the Stage 1/3 attempts queue consumer in wrangler.jsonc', () => {
    const wranglerPath = resolve(__dirname, '..', 'wrangler.jsonc');
    const config = JSON.parse(readFileSync(wranglerPath, 'utf8')) as {
      queues?: {
        consumers?: { queue: string; dead_letter_queue?: string }[];
      };
    };
    const consumer = config.queues?.consumers?.find(
      (c) => c.queue === 'baci-quiz-attempts-stage1'
    );
    expect(consumer?.dead_letter_queue).toBe('baci-quiz-attempts-stage1-dlq');
  });
});
