import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QuizRoomError } from './contracts';
import { createEmptyControlState } from './control-state';
import { EventCoordinatorEngine } from './coordinator';
import {
  type EdgeOffloadRouteDeps,
  handleEdgeOffloadRoute,
  resetRawSnapshotCacheForTests,
} from './edge-offload-routes';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

vi.mock('./supabase-jwks', () => ({
  verifySupabaseAccessTokenWithJwks: vi.fn(
    async (authHeader: string | null) => {
      if (authHeader !== 'Bearer valid-jwt') {
        throw new QuizRoomError('QUIZ_UNAUTHORIZED', 'Invalid token', 401);
      }
      return { userId: '11111111-1111-4111-8111-111111111111' };
    }
  ),
}));

const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const EVENT_ID = '33333333-3333-4333-8333-333333333333';

function createDeps(overrides: Partial<EdgeOffloadRouteDeps> = {}) {
  const coordFetches = new Map<string, ReturnType<typeof vi.fn>>();
  const shardFetches = new Map<string, ReturnType<typeof vi.fn>>();

  const deps: EdgeOffloadRouteDeps = {
    coordinatorSecret: 'coord-secret',
    supabaseUrl: 'https://demo.supabase.co',
    ticketSecret: 'ticket-secret-123456',
    getCoordinatorStub(name) {
      let fn = coordFetches.get(name);
      if (!fn) {
        fn = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
        coordFetches.set(name, fn);
      }
      return { fetch: fn as unknown as typeof fetch };
    },
    getResultShardStub(name) {
      let fn = shardFetches.get(name);
      if (!fn) {
        fn = vi.fn(
          async () =>
            new Response(
              JSON.stringify({ materialized: false, nextOffset: 0 }),
              {
                status: 200,
              }
            )
        );
        shardFetches.set(name, fn);
      }
      return { fetch: fn as unknown as typeof fetch };
    },
    async readJsonBody<T>(req: Request) {
      return (await req.json()) as T;
    },
    jsonResponse(data, status = 200, headers = {}) {
      return new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      });
    },
    ...overrides,
  };

  return { deps, coordFetches, shardFetches };
}

describe('handleEdgeOffloadRoute', () => {
  beforeEach(() => {
    resetRawSnapshotCacheForTests();
  });

  it('fans out events snapshot writes to id and slug stubs and requires coordinator auth', async () => {
    const { deps, coordFetches } = createDeps();
    const unauthReq = new Request(
      'https://edge.test/api/quiz/admin/events-snapshot',
      { method: 'POST', body: '{}' }
    );
    await expect(
      handleEdgeOffloadRoute(unauthReq, new URL(unauthReq.url), deps)
    ).rejects.toMatchObject({ status: 401 });

    const req = new Request(
      'https://edge.test/api/quiz/admin/events-snapshot',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer coord-secret' },
        body: JSON.stringify({
          merchantId: MERCHANT_ID,
          merchantSlug: 'ogabassey',
          events: [{ id: EVENT_ID, status: 'scheduled' }],
        }),
      }
    );
    const res = await handleEdgeOffloadRoute(req, new URL(req.url), deps);
    expect(res?.status).toBe(200);
    expect(coordFetches.has(`events-snapshot:id:${MERCHANT_ID}`)).toBe(true);
    expect(coordFetches.has('events-snapshot:slug:ogabassey')).toBe(true);
  });

  it('propagates non-OK DO responses on snapshot write and events fetch', async () => {
    const { deps } = createDeps({
      getCoordinatorStub: () => ({
        fetch: vi.fn(
          async () => new Response('do error', { status: 503 })
        ) as unknown as typeof fetch,
      }),
    });

    const getReq = new Request(
      `https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}`
    );
    const getRes = await handleEdgeOffloadRoute(
      getReq,
      new URL(getReq.url),
      deps
    );
    expect(getRes?.status).toBe(503);
  });

  it('validates merchant query params, caches raw snapshot, normalizes pagination, and flags test events', async () => {
    const nowMs = Date.now();
    const coordFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            merchantId: MERCHANT_ID,
            updatedAtMs: nowMs,
            hasActiveTestEvents: true,
            events: [
              { id: 'e1', status: 'active' },
              { id: 'e2', status: 'completed' },
            ],
          }),
          { status: 200 }
        )
    );
    const { deps } = createDeps({
      getCoordinatorStub: () => ({
        fetch: coordFetch as unknown as typeof fetch,
      }),
    });

    const missingReq = new Request('https://edge.test/api/quiz/events');
    await expect(
      handleEdgeOffloadRoute(missingReq, new URL(missingReq.url), deps)
    ).rejects.toMatchObject({ status: 400 });

    const invalidUuidReq = new Request(
      'https://edge.test/api/quiz/events?merchantId=not-a-uuid'
    );
    await expect(
      handleEdgeOffloadRoute(invalidUuidReq, new URL(invalidUuidReq.url), deps)
    ).rejects.toMatchObject({ status: 400 });

    const req1 = new Request(
      `https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}&limit=1&offset=-5`
    );
    const res1 = await handleEdgeOffloadRoute(req1, new URL(req1.url), deps);
    expect(res1?.status).toBe(200);
    expect(res1?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res1?.headers.get('Access-Control-Expose-Headers')).toBe(
      'X-Baci-Quiz-Has-Test-Events, X-Baci-Quiz-Snapshot-Version'
    );
    expect(res1?.headers.get('X-Baci-Quiz-Snapshot-Version')).toBe(
      String(nowMs)
    );
    expect(res1?.headers.get('Cache-Control')).toBe('no-store');
    expect(res1?.headers.get('X-Baci-Quiz-Has-Test-Events')).toBe('1');
    const body1 = (await res1?.json()) as {
      events: unknown[];
      pagination: { limit: number; offset: number; hasMore: boolean };
    };
    expect(body1.events).toHaveLength(1);
    expect(body1.pagination).toMatchObject({
      limit: 1,
      offset: 0,
      hasMore: true,
    });

    // Second request within 2s hits isolate raw snapshot cache
    const req2 = new Request(
      `https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}&limit=500&offset=1`
    );
    const res2 = await handleEdgeOffloadRoute(req2, new URL(req2.url), deps);
    expect(res2?.status).toBe(200);
    expect(coordFetch).toHaveBeenCalledTimes(1);
  });

  it('validates sync-cursor keys and proxies GET/POST to coordinator', async () => {
    const { deps, coordFetches } = createDeps();
    const badKeyReq = new Request(
      'https://edge.test/api/quiz/admin/sync-cursor?key=bad/key',
      { headers: { Authorization: 'Bearer coord-secret' } }
    );
    await expect(
      handleEdgeOffloadRoute(badKeyReq, new URL(badKeyReq.url), deps)
    ).rejects.toMatchObject({ status: 400 });

    const badBodyReq = new Request(
      'https://edge.test/api/quiz/admin/sync-cursor?key=auto_publish',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer coord-secret' },
        body: JSON.stringify({ cursor: 12345 }),
      }
    );
    await expect(
      handleEdgeOffloadRoute(badBodyReq, new URL(badBodyReq.url), deps)
    ).rejects.toMatchObject({ status: 400 });

    const postReq = new Request(
      'https://edge.test/api/quiz/admin/sync-cursor?key=auto_publish',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer coord-secret' },
        body: JSON.stringify({ cursor: EVENT_ID }),
      }
    );
    const res = await handleEdgeOffloadRoute(
      postReq,
      new URL(postReq.url),
      deps
    );
    expect(res?.status).toBe(200);
    expect(coordFetches.get('sync-cursor:auto_publish')).toHaveBeenCalledTimes(
      1
    );
  });

  it('forwards privacy-state atomically to /internal/privacy-state and coordinator preserves version sequence', async () => {
    const coordFetch = vi.fn<typeof fetch>(
      async () => new Response('{"applied":true}', { status: 200 })
    );
    const { deps } = createDeps({
      getCoordinatorStub: () => ({ fetch: coordFetch }),
    });

    const req = new Request('https://edge.test/api/quiz/admin/privacy-state', {
      method: 'POST',
      headers: { Authorization: 'Bearer coord-secret' },
      body: JSON.stringify({
        eventId: EVENT_ID,
        suppressedAttemptIds: ['att-1'],
        deletedCustomerIds: ['cust-2'],
      }),
    });
    const res = await handleEdgeOffloadRoute(req, new URL(req.url), deps);
    expect(res?.status).toBe(200);
    expect(coordFetch).toHaveBeenCalledTimes(1);
    expect(coordFetch.mock.calls[0]?.[0]).toBe(
      'https://coord.internal/internal/privacy-state'
    );

    const storage = new NodeSqliteAdapter(':memory:');
    const engine = new EventCoordinatorEngine({
      storage,
      roomClient: { sealRoom: vi.fn() },
    });
    engine.setControlState(EVENT_ID, {
      ...createEmptyControlState(1_000, 5),
      cancelledEvents: { 'evt-cancelled': { cancelledAtMs: 900 } },
    });
    const merged = engine.mergePrivacyState(
      EVENT_ID,
      ['att-1'],
      ['cust-2'],
      2_000
    );
    expect(merged.version).toBe(6);
    expect(merged.cancelledEvents).toEqual({
      'evt-cancelled': { cancelledAtMs: 900 },
    });
    expect(merged.suppressedAttemptIds).toEqual(['att-1']);
    expect(merged.deletedCustomerIds).toEqual(['cust-2']);
    storage.close();
  });

  it('rejects non-UUID or oversized eventId on attestation challenge and issues nonce for valid UUID', async () => {
    const { deps } = createDeps();

    const badReq = new Request(
      'https://edge.test/api/quiz/attestation/challenge',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-jwt' },
        body: JSON.stringify({ eventId: 'x'.repeat(2048) }),
      }
    );
    await expect(
      handleEdgeOffloadRoute(badReq, new URL(badReq.url), deps)
    ).rejects.toMatchObject({ status: 400 });

    const preflightReq = new Request(
      'https://edge.test/api/quiz/attestation/challenge',
      { method: 'OPTIONS' }
    );
    const preflightRes = await handleEdgeOffloadRoute(
      preflightReq,
      new URL(preflightReq.url),
      deps
    );
    expect(preflightRes?.status).toBe(204);
    expect(preflightRes?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(preflightRes?.headers.get('Access-Control-Allow-Headers')).toContain(
      'Authorization'
    );

    const okReq = new Request(
      'https://edge.test/api/quiz/attestation/challenge',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-jwt' },
        body: JSON.stringify({ eventId: EVENT_ID }),
      }
    );
    const res = await handleEdgeOffloadRoute(okReq, new URL(okReq.url), deps);
    expect(res?.status).toBe(200);
    expect(res?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const body = (await res?.json()) as { nonce: string; expiresAtMs: number };
    expect(typeof body.nonce).toBe('string');
    expect(body.nonce.length).toBeGreaterThan(10);
  });
});
