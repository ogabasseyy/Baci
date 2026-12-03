import { describe, expect, it, vi } from 'vitest';
import { QuizRoomError } from './contracts';
import {
  type EdgeOffloadRouteDeps,
  handleEdgeOffloadRoute,
} from './edge-offload-routes';

vi.mock('./supabase-jwks', () => ({
  verifySupabaseAccessTokenWithJwks: vi.fn(
    async (authHeader: string | null) => {
      if (authHeader !== 'Bearer valid-jwt') {
        throw new QuizRoomError('QUIZ_UNAUTHORIZED', 'Invalid token', 401);
      }
      return { userId: '33333333-3333-4333-8333-333333333333' };
    }
  ),
}));

const EVENT_ID = '22222222-2222-4222-8222-222222222222';

function createAdminDeps(overrides: Partial<EdgeOffloadRouteDeps> = {}) {
  const coordFetches = new Map<string, ReturnType<typeof vi.fn>>();
  const deps: EdgeOffloadRouteDeps = {
    coordinatorSecret: 'coord-secret',
    ticketSecret: 'ticket-secret',
    supabaseUrl: 'https://proj.supabase.co',
    readJsonBody: async <T>(req: Request) => (await req.json()) as T,
    jsonResponse: (data: unknown, status = 200, headers = {}) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      }),
    getCoordinatorStub: (name: string) => {
      let fn = coordFetches.get(name);
      if (!fn) {
        fn = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
        coordFetches.set(name, fn);
      }
      return { fetch: fn as unknown as typeof fetch };
    },
    getResultShardStub: () => ({
      fetch: vi.fn(async () => new Response('{"ok":true}', { status: 200 })),
    }),
    ...overrides,
  };
  return { deps, coordFetches };
}

describe('handleEdgeOffloadRoute admin & attestation routes', () => {
  it('validates sync-cursor keys and proxies GET/POST to coordinator', async () => {
    const { deps, coordFetches } = createAdminDeps();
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

  it('forwards privacy-state atomically to /internal/privacy-state', async () => {
    const coordFetch = vi.fn<typeof fetch>(async (input) =>
      String(input).includes('/internal/edge-claim-purge')
        ? new Response(JSON.stringify({ deleted: false }), { status: 200 })
        : new Response('{"applied":true}', { status: 200 })
    );
    const { deps } = createAdminDeps({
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
    expect(
      coordFetch.mock.calls.some(
        (c) => c[0] === 'https://coord.internal/internal/privacy-state'
      )
    ).toBe(true);
  });

  it('rejects non-UUID or oversized eventId on attestation challenge and issues nonce for valid UUID', async () => {
    const { deps } = createAdminDeps();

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
