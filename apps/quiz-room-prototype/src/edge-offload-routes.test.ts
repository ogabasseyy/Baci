import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QuizRoomError } from './contracts';
import {
  handleEdgeOffloadRoute,
  resetRawSnapshotCacheForTests,
} from './edge-offload-routes';
import { signAdmissionTicket } from './ticket';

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

import {
  createDeps,
  EVENT_ID,
  MERCHANT_ID,
} from '../test/fixtures/edge-offload';

describe('handleEdgeOffloadRoute', () => {
  beforeEach(() => {
    resetRawSnapshotCacheForTests();
  });

  it('propagates a non-OK event snapshot response after verifying revocation state', async () => {
    const { deps } = createDeps({
      getCoordinatorStub: () => ({
        fetch: vi.fn(async (input: RequestInfo | URL) =>
          String(input).includes('/internal/control-state')
            ? Response.json({ deletedCustomerIds: [] })
            : new Response('do error', { status: 503 })
        ) as unknown as typeof fetch,
      }),
    });

    const ticket = await signAdmissionTicket(
      {
        admissionId: 'adm-0',
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        roomId: 'room-1',
        userId: 'u-1',
        customerId: 'c-1',
        deviceHash: 'dev-1',
        leaderboardUsername: 'Ada',
        issuedAtMs: Date.now() - 1_000,
        expiresAtMs: Date.now() + 60_000,
      },
      'ticket-secret-123456'
    );
    const getReq = new Request(
      `https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}`,
      { headers: { 'X-Baci-Quiz-Ticket': ticket } }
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
    const coordFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/internal/control-state')) {
        return new Response(JSON.stringify({ deletedCustomerIds: [] }), {
          status: 200,
        });
      }
      return new Response(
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
      );
    });
    const { deps } = createDeps({
      getCoordinatorStub: () => ({
        fetch: coordFetch as unknown as typeof fetch,
      }),
    });

    const ticket = await signAdmissionTicket(
      {
        admissionId: 'adm-1',
        eventId: EVENT_ID,
        merchantId: MERCHANT_ID,
        roomId: 'room-1',
        userId: 'u-1',
        customerId: 'c-1',
        deviceHash: 'dev-1',
        leaderboardUsername: 'Ada',
        issuedAtMs: nowMs - 1_000,
        expiresAtMs: nowMs + 60_000,
      },
      'ticket-secret-123456'
    );
    const otherMerchantTicket = await signAdmissionTicket(
      {
        admissionId: 'adm-2',
        eventId: EVENT_ID,
        merchantId: '99999999-9999-4999-8999-999999999999',
        roomId: 'room-1',
        userId: 'u-2',
        customerId: 'c-2',
        deviceHash: 'dev-2',
        leaderboardUsername: 'Bola',
        issuedAtMs: nowMs - 1_000,
        expiresAtMs: nowMs + 60_000,
      },
      'ticket-secret-123456'
    );
    const authHeaders = { 'X-Baci-Quiz-Ticket': ticket };

    // Unauthenticated reads are rejected with 401
    await expect(
      handleEdgeOffloadRoute(
        new Request(
          `https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}`
        ),
        new URL(`https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}`),
        deps
      )
    ).rejects.toMatchObject({ status: 401 });

    // Cross-merchant ticket is rejected with 403
    await expect(
      handleEdgeOffloadRoute(
        new Request(
          `https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}`,
          {
            headers: { 'X-Baci-Quiz-Ticket': otherMerchantTicket },
          }
        ),
        new URL(`https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}`),
        deps
      )
    ).rejects.toMatchObject({ status: 403 });

    const missingReq = new Request('https://edge.test/api/quiz/events', {
      headers: authHeaders,
    });
    await expect(
      handleEdgeOffloadRoute(missingReq, new URL(missingReq.url), deps)
    ).rejects.toMatchObject({ status: 400 });

    const invalidUuidReq = new Request(
      'https://edge.test/api/quiz/events?merchantId=not-a-uuid',
      { headers: authHeaders }
    );
    await expect(
      handleEdgeOffloadRoute(invalidUuidReq, new URL(invalidUuidReq.url), deps)
    ).rejects.toMatchObject({ status: 400 });

    const req1 = new Request(
      `https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}&limit=1&offset=-5`,
      { headers: authHeaders }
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

    // Second request within 2s hits isolate control-state + raw snapshot caches
    const req2 = new Request(
      `https://edge.test/api/quiz/events?merchantId=${MERCHANT_ID}&limit=500&offset=1`,
      { headers: authHeaders }
    );
    const res2 = await handleEdgeOffloadRoute(req2, new URL(req2.url), deps);
    expect(res2?.status).toBe(200);
    expect(coordFetch).toHaveBeenCalledTimes(2);
  });
});
