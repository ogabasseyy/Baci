import { describe, expect, it } from 'vitest';
import { type QuizEventConfig, QuizRoomError } from '../src/contracts';
import { orchestrateInitRooms } from '../src/init-rooms-orchestrator';

function makeConfig(eventId: string): QuizEventConfig {
  const nowMs = 1_700_000_000_000;
  return {
    eventId,
    merchantId: 'merch-1',
    mode: 'live',
    contractVersion: 2,
    rulesVersion: 'live-v1',
    questionCount: 1,
    timePerQuestionSeconds: 15,
    maxAttempts: 1,
    startsAtMs: nowMs,
    endsAtMs: nowMs + 60_000,
    status: 'active',
    slots: [
      {
        id: 'slot-1',
        slotIndex: 0,
        active: true,
        variants: [
          {
            id: 'var-1',
            slotId: 'slot-1',
            prompt: 'Q?',
            options: [{ id: 'a', label: 'A' }],
            answerKeyHash: 'a'.repeat(64),
            active: true,
          },
        ],
      },
    ],
  };
}

describe('orchestrateInitRooms', () => {
  it('renews lease between batches, passes provisioning epoch header, and commits', async () => {
    const coordPaths: string[] = [];
    const roomHeaders: Array<string | null> = [];
    const config = makeConfig('evt-orch-1');

    const result = await orchestrateInitRooms({
      roomIds: ['evt-orch-1:room-0', 'evt-orch-1:room-1', 'evt-orch-1:room-2'],
      config,
      batchSize: 2,
      getCoordinatorStub: () => ({
        fetch: async (input) => {
          const path = new URL(input).pathname;
          coordPaths.push(path);
          if (path === '/internal/init-rooms/begin') {
            return new Response(
              JSON.stringify({
                ok: true,
                status: 'reserved',
                provisioningEpoch: 7,
              }),
              { status: 200 }
            );
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
      }),
      getRoomStub: () => ({
        fetch: async (_input, init) => {
          const headers = new Headers(init?.headers);
          roomHeaders.push(headers.get('X-Quiz-Provisioning-Epoch'));
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
      }),
    });

    expect(result).toEqual({
      ok: true,
      eventId: 'evt-orch-1',
      roomCount: 3,
    });
    expect(coordPaths).toEqual([
      '/internal/init-rooms/begin',
      '/internal/init-rooms/renew',
      '/internal/init-rooms/commit',
    ]);
    expect(roomHeaders).toEqual(['7', '7', '7']);
  });

  it('short-circuits on already_frozen without calling room stubs', async () => {
    let roomCalls = 0;
    const result = await orchestrateInitRooms({
      roomIds: ['evt-orch-2:room-0'],
      config: makeConfig('evt-orch-2'),
      getCoordinatorStub: () => ({
        fetch: async () =>
          new Response(JSON.stringify({ ok: true, status: 'already_frozen' }), {
            status: 200,
          }),
      }),
      getRoomStub: () => ({
        fetch: async () => {
          roomCalls += 1;
          return new Response('{}', { status: 200 });
        },
      }),
    });

    expect(result).toEqual({
      ok: true,
      eventId: 'evt-orch-2',
      roomCount: 1,
    });
    expect(roomCalls).toBe(0);
  });

  it('preserves begin 409 error code and releases lease on renew or room failure', async () => {
    await expect(
      orchestrateInitRooms({
        roomIds: ['evt-orch-3:room-0'],
        config: makeConfig('evt-orch-3'),
        getCoordinatorStub: () => ({
          fetch: async () =>
            new Response(
              JSON.stringify({ code: 'QUIZ_PROVISIONING_IN_PROGRESS' }),
              { status: 409 }
            ),
        }),
        getRoomStub: () => ({
          fetch: async () => new Response('{}', { status: 200 }),
        }),
      })
    ).rejects.toMatchObject({
      code: 'QUIZ_PROVISIONING_IN_PROGRESS',
      status: 409,
    });

    const coordPaths: string[] = [];
    await expect(
      orchestrateInitRooms({
        roomIds: ['evt-orch-4:room-0', 'evt-orch-4:room-1'],
        config: makeConfig('evt-orch-4'),
        batchSize: 1,
        getCoordinatorStub: () => ({
          fetch: async (input) => {
            const path = new URL(input).pathname;
            coordPaths.push(path);
            if (path === '/internal/init-rooms/begin') {
              return new Response(
                JSON.stringify({
                  ok: true,
                  status: 'reserved',
                  provisioningEpoch: 1,
                }),
                { status: 200 }
              );
            }
            if (path === '/internal/init-rooms/renew') {
              return new Response(JSON.stringify({ code: 'LEASE_LOST' }), {
                status: 409,
              });
            }
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
          },
        }),
        getRoomStub: () => ({
          fetch: async () =>
            new Response(JSON.stringify({ ok: true }), { status: 200 }),
        }),
      })
    ).rejects.toBeInstanceOf(QuizRoomError);

    expect(coordPaths).toEqual([
      '/internal/init-rooms/begin',
      '/internal/init-rooms/renew',
      '/internal/init-rooms/release',
    ]);
  });
});
