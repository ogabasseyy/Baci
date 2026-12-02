import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cacheRawSnapshot,
  deleteCachedRawSnapshot,
  getCachedRawSnapshot,
  handleEdgeEventsGet,
  parseEventsListQuery,
  resetRawSnapshotCacheForTests,
} from './events-edge-query';
import { signAdmissionTicket } from './ticket';

describe('events-edge-query', () => {
  beforeEach(() => {
    resetRawSnapshotCacheForTests();
  });

  it('validates merchantId/merchantSlug and normalizes pagination bounds', () => {
    expect(
      parseEventsListQuery(
        new URL(
          'https://edge.test/api/quiz/events?merchantSlug=Ogabassey&limit=250&offset=-1'
        )
      )
    ).toEqual({
      stubKey: 'events-snapshot:slug:ogabassey',
      limit: 100,
      offset: 0,
    });

    expect(() =>
      parseEventsListQuery(new URL('https://edge.test/api/quiz/events'))
    ).toThrow(/required/);
    expect(() =>
      parseEventsListQuery(
        new URL('https://edge.test/api/quiz/events?merchantId=bad-uuid')
      )
    ).toThrow(/valid UUID/);
  });

  it('caches fresh raw snapshots for 2s and supports invalidation', () => {
    const nowMs = 1_760_000_000_000;
    const snapshot = {
      merchantId: 'm-1',
      events: [{ id: 'e-1', status: 'active' }],
      updatedAtMs: nowMs,
    };
    cacheRawSnapshot('k1', snapshot, nowMs);
    expect(getCachedRawSnapshot('k1', nowMs + 1_000)).toEqual(snapshot);
    expect(getCachedRawSnapshot('k1', nowMs + 2_500)).toBeUndefined();

    cacheRawSnapshot('k1', snapshot, nowMs);
    deleteCachedRawSnapshot('k1');
    expect(getCachedRawSnapshot('k1', nowMs + 100)).toBeUndefined();
  });

  it('rejects deleted customers with 403 QUIZ_CUSTOMER_DELETED on GET /api/quiz/events', async () => {
    const nowMs = Date.now();
    const merchantId = '22222222-2222-4222-8222-222222222222';
    const eventId = '11111111-1111-4111-8111-111111111111';
    const ticket = await signAdmissionTicket(
      {
        admissionId: 'adm-del',
        eventId,
        merchantId,
        roomId: 'room-1',
        userId: 'u-del',
        customerId: 'c-deleted',
        deviceHash: 'dev-1',
        leaderboardUsername: 'Ada',
        issuedAtMs: nowMs - 1_000,
        expiresAtMs: nowMs + 60_000,
      },
      'secret-123456'
    );
    const coordFetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/internal/control-state')) {
        return new Response(
          JSON.stringify({ deletedCustomerIds: ['c-deleted'] }),
          { status: 200 }
        );
      }
      return new Response('unexpected', { status: 500 });
    });

    await expect(
      handleEdgeEventsGet(
        new Request(
          `https://edge.test/api/quiz/events?merchantId=${merchantId}`,
          {
            headers: { 'X-Baci-Quiz-Ticket': ticket },
          }
        ),
        new URL(`https://edge.test/api/quiz/events?merchantId=${merchantId}`),
        {
          ticketSecret: 'secret-123456',
          getCoordinatorStub: () => ({
            fetch: coordFetch as unknown as typeof fetch,
          }),
          jsonResponse: (data, status, headers) =>
            new Response(JSON.stringify(data), {
              status: status ?? 200,
              headers,
            }),
        }
      )
    ).rejects.toMatchObject({ status: 403, code: 'QUIZ_CUSTOMER_DELETED' });
  });
});
