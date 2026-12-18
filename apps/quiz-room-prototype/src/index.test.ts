import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { issueEdgeAttestationChallenge } from './edge-attestation';
import worker, { EventCoordinatorDO, QuizRoomDO } from './index';
import { signAdmissionTicket } from './ticket';

const TICKET_SECRET = 'test-ticket-secret-32-chars-minimum!';
const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const MERCHANT_ID = '33333333-3333-4333-8333-333333333333';

function createMockNamespace(
  handler: (req: Request, name: string) => Promise<Response>
) {
  return {
    idFromName(name: string) {
      return { toString: () => name };
    },
    get(id: { toString: () => string }) {
      const name = id.toString();
      return {
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const req =
            input instanceof Request ? input : new Request(String(input), init);
          return handler(req, name);
        },
      };
    },
  };
}

describe('worker entrypoint (index.ts)', () => {
  it('routes different events to isolated settlement coordinators', async () => {
    const coordinatorSecret = 'local-coordinator-secret';
    const routed = vi.fn(async (request: Request, name: string) => {
      const body = (await request.json()) as { eventId: string };
      return Response.json({
        path: new URL(request.url).pathname,
        name,
        ...body,
      });
    });
    const env = {
      QUIZ_INTERNAL_COORDINATOR_SECRET: coordinatorSecret,
      EVENT_COORDINATOR: createMockNamespace(routed),
    } as never;

    for (const eventId of [EVENT_ID, '44444444-4444-4444-8444-444444444444']) {
      for (const action of ['freeze', 'sweep']) {
        const response = await worker.fetch(
          new Request(`https://edge.test/api/quiz/coordinator/${action}`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${coordinatorSecret}` },
            body: JSON.stringify({ eventId }),
          }),
          env
        );
        expect(await response.json()).toEqual({
          path: `/internal/${action}`,
          name: eventId,
          eventId,
        });
      }
    }
  });

  it('forwards an archive activation retry only through the authorized event route', async () => {
    const routed = vi.fn(async (request: Request, name: string) =>
      Response.json({
        path: new URL(request.url).pathname,
        name,
        body: await request.json(),
      })
    );
    const env = {
      QUIZ_INTERNAL_COORDINATOR_SECRET: 'local-coordinator-secret',
      EVENT_COORDINATOR: createMockNamespace(routed),
    } as never;
    const body = {
      eventId: EVENT_ID,
      snapshot: { sourceConfirmedAtMs: 42, privacyRevision: 42, version: 3 },
      retryArchiveActivation: true,
    };
    const request = (secret: string) =>
      new Request('https://edge.test/api/quiz/admin/control-state', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}` },
        body: JSON.stringify(body),
      });
    expect((await worker.fetch(request('wrong'), env)).status).toBe(403);
    expect(routed).not.toHaveBeenCalled();
    const response = await worker.fetch(
      request('local-coordinator-secret'),
      env
    );
    expect(await response.json()).toEqual({
      path: '/internal/control-state',
      name: EVENT_ID,
      body: {
        eventId: EVENT_ID,
        snapshot: { version: 3 },
        retryArchiveActivation: true,
      },
    });
  });

  it('refreshes prepared admission source from the committed launch heartbeat', async () => {
    const refreshed = {
      confirmedAtMs: 1234,
      cancelled: false,
      admissionClosed: false,
      admissionAgeBlockedCustomerIds: [],
      admissionEmailRevisionByCustomer: {},
      revokedTesterKeys: [],
      blockedCustomerKeys: [],
      deletedCustomerIds: [],
      disqualifiedAttemptIds: [],
      suppressedAttemptIds: [],
    };
    const upstream = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json(refreshed));
    try {
      const recordSourceControl = vi.fn();
      const scheduleEarlier = vi.fn();
      const coordinator = Object.assign(
        Object.create(EventCoordinatorDO.prototype),
        {
          ctx: { storage: { get: vi.fn().mockResolvedValue(EVENT_ID) } },
          env: {
            SUPABASE_URL: 'https://source.example',
            SUPABASE_ANON_KEY: 'fixture-gateway',
            QUIZ_BATCH_WORKER_JWT: 'fixture-jwt',
          },
          engine: {
            recordSourceControl,
            refreshControlStateFreshness: vi
              .fn()
              .mockReturnValue({ updatedAtMs: 1234 }),
          },
          alarmController: {
            ensureForEvent: vi.fn(),
            scheduleEarlier,
          },
        }
      ) as InstanceType<typeof EventCoordinatorDO>;
      const env = {
        QUIZ_INTERNAL_COORDINATOR_SECRET: 'fixture-secret',
        EVENT_COORDINATOR: createMockNamespace((request) =>
          coordinator.fetch(request)
        ),
      } as never;
      const heartbeat = (refreshAdmissionSource?: boolean) =>
        worker.fetch(
          new Request('https://edge.test/api/quiz/admin/heartbeat', {
            method: 'POST',
            headers: { Authorization: 'Bearer fixture-secret' },
            body: JSON.stringify({ eventId: EVENT_ID, refreshAdmissionSource }),
          }),
          env
        );
      expect((await heartbeat()).status).toBe(200);
      expect(upstream).not.toHaveBeenCalled();
      expect((await heartbeat(true)).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(1);
      expect(recordSourceControl).toHaveBeenCalledWith(EVENT_ID, refreshed);
      upstream.mockRejectedValueOnce(new Error('temporarily offline'));
      expect((await heartbeat(true)).status).toBe(503);
      expect(recordSourceControl).toHaveBeenCalledTimes(1);
      expect(scheduleEarlier).toHaveBeenCalledExactlyOnceWith(
        expect.any(Number)
      );
    } finally {
      upstream.mockRestore();
    }
  });

  it('checks source-confirmed eligibility before returning room admission context', async () => {
    const now = Date.now();
    const config = { eventId: EVENT_ID };
    const subject = {
      eventId: EVENT_ID,
      userId: USER_ID,
      customerId: 'customer',
    };
    const state = {
      ...createEmptyControlState(now),
      sourceConfirmedAtMs: now,
      admissionAgeBlockedCustomerIds: [subject.customerId],
      admissionEmailRevisionByCustomer: {},
    };
    const controlState = new QuizControlStateStore(state);
    const refreshAdmissionControl = vi.fn();
    const room = Object.assign(Object.create(QuizRoomDO.prototype), {
      engine: { getAdmissionConfig: () => config },
      controlState,
      refreshAdmissionControl,
    }) as InstanceType<typeof QuizRoomDO>;
    const request = () =>
      new Request('https://room.internal/internal/admission-context', {
        method: 'POST',
        body: JSON.stringify(subject),
      });
    expect((await room.fetch(request())).status).toBe(403);
    expect(refreshAdmissionControl).toHaveBeenCalledExactlyOnceWith(EVENT_ID);

    controlState.applySnapshot({
      ...state,
      version: state.version + 1,
      admissionAgeBlockedCustomerIds: [],
      admissionEmailRevisionByCustomer: {},
    });
    expect((await room.fetch(request())).status).toBe(200);
  });

  it('reports that live edge check-in is disabled before reading an admission pass', async () => {
    const response = await worker.fetch(
      new Request(`https://edge.test/api/quiz/events/${EVENT_ID}/check-in`, {
        method: 'POST',
      }),
      {} as never
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: 'QUIZ_EDGE_ADMISSION_DISABLED',
    });
  });

  it.each([
    'coordinator',
    'mirror',
  ])('sets retry guidance on admin publication 503 from the %s', async (failure) => {
    const coordinatorSecret = 'local-coordinator-secret';
    const response = await worker.fetch(
      new Request('https://edge.test/api/quiz/admin/events-snapshot', {
        method: 'POST',
        headers: { Authorization: `Bearer ${coordinatorSecret}` },
        body: JSON.stringify({ merchantId: MERCHANT_ID, events: [] }),
      }),
      {
        QUIZ_INTERNAL_COORDINATOR_SECRET: coordinatorSecret,
        EVENT_COORDINATOR: createMockNamespace(async () =>
          failure === 'coordinator'
            ? Response.json(
                { code: 'COORDINATOR_UNAVAILABLE' },
                { status: 503 }
              )
            : Response.json({
                applied: true,
                mirrored: false,
                snapshot: {
                  merchantId: MERCHANT_ID,
                  updatedAtMs: Date.now(),
                  events: [],
                },
              })
        ),
      } as never
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(await response.json()).toMatchObject({
      code:
        failure === 'coordinator'
          ? 'COORDINATOR_UNAVAILABLE'
          : 'QUIZ_SNAPSHOT_MIRROR_FAILED',
    });
  });

  it('enforces edge attestation on POST /api/quiz/events/:eventId/start when QUIZ_REQUIRE_EDGE_ATTESTATION=true', async () => {
    const roomFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ attemptId: 'att-1' }), { status: 200 })
    );
    const nowMs = Date.now();
    const ticket = await signAdmissionTicket(
      {
        admissionId: '44444444-4444-4444-8444-444444444444',
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        userId: USER_ID,
        customerId: '55555555-5555-4555-8555-555555555555',
        roomId: 'room-0',
        mode: 'live',
        deviceHash: 'a'.repeat(64),
        leaderboardUsername: 'PlayerOne',
        issuedAtMs: nowMs - 1_000,
        expiresAtMs: nowMs + 60_000,
      },
      TICKET_SECRET
    );

    const env = {
      QUIZ_ROOM: createMockNamespace(roomFetch),
      EVENT_COORDINATOR: createMockNamespace(
        async () => new Response('{"ok":true}', { status: 200 })
      ),
      LIVE_RANK_INDEX: createMockNamespace(
        async () => new Response('{"ok":true}', { status: 200 })
      ),
      RESULT_SHARD: createMockNamespace(
        async () => new Response('{"ok":true}', { status: 200 })
      ),
      QUIZ_TICKET_SECRET: TICKET_SECRET,
      QUIZ_REQUIRE_EDGE_ATTESTATION: 'true',
    } as never;

    // Missing attestation nonce must fail closed with 401 QUIZ_ATTESTATION_REQUIRED
    const missingNonceReq = new Request(
      `https://edge.test/api/quiz/events/${EVENT_ID}/start`,
      {
        method: 'POST',
        headers: { 'X-Baci-Quiz-Ticket': ticket },
        body: JSON.stringify({ startRequestId: 'req-1' }),
      }
    );
    const rejected = await worker.fetch(missingNonceReq, env);
    expect(rejected.status).toBe(401);
    const rejectedBody = (await rejected.json()) as { code?: string };
    expect(rejectedBody.code).toBe('QUIZ_ATTESTATION_REQUIRED');
    expect(roomFetch).not.toHaveBeenCalled();

    // Valid signed attestation nonce succeeds and forwards to QUIZ_ROOM
    const challenge = await issueEdgeAttestationChallenge({
      userId: USER_ID,
      eventId: EVENT_ID,
      secret: TICKET_SECRET,
      nowMs,
    });
    const validReq = new Request(
      `https://edge.test/api/quiz/events/${EVENT_ID}/start`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Baci-Quiz-Ticket': ticket,
          'X-Baci-Quiz-Attestation-Nonce': challenge.nonce,
        },
        body: JSON.stringify({
          startRequestId: '66666666-6666-4666-8666-666666666666',
          acceptedRulesVersion: 'live-v1',
          appVersion: '2.11.0',
          integrityTier: 'device',
          platform: 'android',
          termsAccepted: true,
        }),
      }
    );
    const accepted = await worker.fetch(validReq, env);
    expect(accepted.status).toBe(200);
    expect(roomFetch).toHaveBeenCalledTimes(1);
  });

  it('handles OPTIONS preflight on /api/quiz/attestation/challenge through the Worker entrypoint', async () => {
    const env = {
      QUIZ_ROOM: createMockNamespace(async () => new Response('{}')),
      EVENT_COORDINATOR: createMockNamespace(async () => new Response('{}')),
      LIVE_RANK_INDEX: createMockNamespace(async () => new Response('{}')),
      RESULT_SHARD: createMockNamespace(async () => new Response('{}')),
    } as never;

    const res = await worker.fetch(
      new Request('https://edge.test/api/quiz/attestation/challenge', {
        method: 'OPTIONS',
      }),
      env
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
});
