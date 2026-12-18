import { describe, expect, it, vi } from 'vitest';
import type { QuizEventConfig } from '../src/contracts';
import { QuizControlStateStore } from '../src/control-state';
import { EventCoordinatorEngine } from '../src/coordinator';
import { quizAnswerKeyHash } from '../src/crypto';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';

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

const COORD_SECRET = 'init-rooms-route-secret';

function createStubNamespace(
  handler: (idName: string, path: string, body: unknown) => unknown
) {
  return {
    idFromName: (name: string) => name,
    get: (id: string) => ({
      fetch: async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        const body =
          typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        return new Response(JSON.stringify(handler(id, url.pathname, body)), {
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
        id: '00000000-0000-4000-8000-000000000001',
        slotIndex: 0,
        active: true,
        variants: [
          {
            id: 'var-1',
            slotId: '00000000-0000-4000-8000-000000000001',
            prompt: '2+2?',
            options: [
              { id: 'opt-a', label: '4' },
              { id: 'opt-b', label: '5' },
            ],
            answerKeyHash: correctHash,
            active: true,
          },
        ],
      },
    ],
  };
}

function makeBaseEnv(overrides: {
  QUIZ_ROOM: unknown;
  EVENT_COORDINATOR: unknown;
}) {
  return {
    QUIZ_TICKET_SECRET: 't-sec',
    QUIZ_JWT_SECRET: 'j-sec',
    QUIZ_INTERNAL_COORDINATOR_SECRET: COORD_SECRET,
    LIVE_RANK_INDEX: createStubNamespace(() => ({ ok: true })),
    RESULT_SHARD: createStubNamespace(() => ({ ok: true })),
    DEMO_STATE: createStubNamespace(() => ({ ok: true })),
    ...overrides,
  };
}

function postInitRooms(env: unknown, body: unknown) {
  return worker.fetch(
    new Request('https://quiz.test/api/quiz/admin/init-rooms', {
      method: 'POST',
      headers: { Authorization: `Bearer ${COORD_SECRET}` },
      body: JSON.stringify(body),
    }),
    env as never
  );
}

describe('POST /api/quiz/admin/init-rooms', () => {
  it('begins provisioning before QuizRoomDO /internal/init and commits freeze only after rooms succeed', async () => {
    const order: string[] = [];
    const env = makeBaseEnv({
      QUIZ_ROOM: createStubNamespace((id, path) => {
        order.push(`room:${id}:${path}`);
        return { ok: true, roomId: id };
      }),
      EVENT_COORDINATOR: createStubNamespace((id, path) => {
        order.push(`coord:${id}:${path}`);
        return path === '/internal/init-rooms/begin'
          ? { ok: true, status: 'reserved', provisioningEpoch: 1 }
          : { ok: true };
      }),
    });

    const config = await makeConfig('evt-order-1', Date.now());
    const res = await postInitRooms(env, {
      roomIds: [' evt-order-1:room-0000 ', 'evt-order-1:room-0001'],
      config,
    });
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

  it('releases lease without committing freeze on room init failure and rejects invalid payloads before DO calls', async () => {
    const coordCalls: string[] = [];
    const env = makeBaseEnv({
      QUIZ_ROOM: {
        idFromName: (name: string) => name,
        get: (id: string) => ({
          fetch: async () =>
            Response.json(
              { ok: !id.endsWith('room-0001') },
              { status: id.endsWith('room-0001') ? 503 : 200 }
            ),
        }),
      },
      EVENT_COORDINATOR: createStubNamespace((id, path) => {
        coordCalls.push(`${id}:${path}`);
        return path === '/internal/init-rooms/begin'
          ? { ok: true, status: 'reserved', provisioningEpoch: 1 }
          : { ok: true };
      }),
    });

    const badRes = await postInitRooms(env, {
      roomIds: [],
      config: { eventId: 'evt-bad' },
    });
    expect(badRes.status).toBe(400);
    expect(coordCalls).toEqual([]);

    const config = await makeConfig('evt-order-fail', Date.now());
    const failRes = await postInitRooms(env, {
      roomIds: ['evt-order-fail:room-0000', 'evt-order-fail:room-0001'],
      config,
    });
    expect(failRes.status).toBe(503);
    expect(coordCalls).toEqual([
      'evt-order-fail:/internal/init-rooms/begin',
      'evt-order-fail:/internal/init-rooms/release',
    ]);
  });

  it('seeds fresh control state before room init, serializes overlapping requests, and rejects post-freeze drift', async () => {
    const coordinator = new EventCoordinatorEngine({
      storage: new NodeSqliteAdapter(':memory:'),
      roomClient: {
        sealRoom: async () => {
          throw new Error('unexpected seal call');
        },
      },
    });
    const roomInits: string[] = [];
    let controlStateFreshDuringRoomInit = false;
    let releaseFirstRoom: () => void = () => {};
    const firstRoomGate = new Promise<void>((r) => {
      releaseFirstRoom = r;
    });
    let signalEntered: () => void = () => {};
    const firstRoomEntered = new Promise<void>((r) => {
      signalEntered = r;
    });
    let holdFirstRoom = true;

    const env = makeBaseEnv({
      QUIZ_ROOM: {
        idFromName: (name: string) => name,
        get: (id: string) => ({
          fetch: async () => {
            roomInits.push(id);
            const snapshot = coordinator.getControlState('evt-lost-ack');
            if (snapshot !== null) {
              const store = new QuizControlStateStore();
              store.applySnapshot(snapshot);
              store.assertFreshForNewStart(Date.now());
              controlStateFreshDuringRoomInit = true;
            }
            if (holdFirstRoom) {
              holdFirstRoom = false;
              signalEntered();
              await firstRoomGate;
            }
            return Response.json({ ok: true, roomId: id });
          },
        }),
      },
      EVENT_COORDINATOR: {
        idFromName: (name: string) => name,
        get: () => ({
          fetch: async (input: string, init?: RequestInit) => {
            const url = new URL(input);
            const body = JSON.parse(String(init?.body ?? '{}'));
            try {
              if (url.pathname === '/internal/init-rooms/begin') {
                const res = coordinator.beginInitProvisioning({
                  ...body,
                  nowMs: body.nowMs ?? Date.now(),
                });
                return Response.json({ ok: true, ...res });
              }
              if (url.pathname === '/internal/init-rooms/commit') {
                coordinator.commitInitProvisioning(body);
                return Response.json({ ok: true });
              }
              if (url.pathname === '/internal/init-rooms/release') {
                coordinator.releaseInitProvisioning(body);
                return Response.json({ ok: true });
              }
              return Response.json({}, { status: 404 });
            } catch (err) {
              const e = err as { status?: number; code?: string };
              return Response.json(
                { code: e?.code ?? 'INTERNAL_ERROR', error: String(err) },
                { status: e?.status ?? 500 }
              );
            }
          },
        }),
      },
    });

    const configV1 = await makeConfig('evt-lost-ack', Date.now());
    const post = (config: QuizEventConfig) =>
      postInitRooms(env, { roomIds: ['evt-lost-ack:room-0000'], config });

    const firstPromise = post(configV1);
    await firstRoomEntered;
    expect(controlStateFreshDuringRoomInit).toBe(true);

    const overlapRes = await post({
      ...configV1,
      endsAtMs: configV1.endsAtMs + 45_000,
    });
    expect(overlapRes.status).toBe(409);
    expect(((await overlapRes.json()) as { code?: string }).code).toBe(
      'QUIZ_PROVISIONING_IN_PROGRESS'
    );
    expect(roomInits).toEqual(['evt-lost-ack:room-0000']);

    releaseFirstRoom();
    expect((await firstPromise).status).toBe(200);

    roomInits.length = 0;
    expect((await post(configV1)).status).toBe(200);
    expect(roomInits).toEqual([]);
    expect((await post({ ...configV1, rulesVersion: 'live-v2' })).status).toBe(
      409
    );
    expect(roomInits).toEqual([]);
  });
});
