import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCachedRawSnapshot,
  handleEdgeEventsGet,
  resetRawSnapshotCacheForTests,
} from './events-edge-query';
import { signAdmissionTicket } from './ticket';

describe('events-edge-query', () => {
  beforeEach(() => {
    resetRawSnapshotCacheForTests();
  });

  it.each([
    'corrupt',
    'misbound',
    'upstream failure',
    'transport failure',
  ])('rejects %s coordinator snapshots with retry guidance', async (mode) => {
    const merchantId = '22222222-2222-4222-8222-222222222222';
    const ticket = await signAdmissionTicket(
      {
        merchantId,
        customerId: 'customer',
        userId: 'user',
        eventId: 'event',
        roomId: 'room',
        deviceHash: 'device',
        leaderboardUsername: 'Ada',
        expiresAtMs: Date.now() + 60000,
      },
      'secret-123456'
    );
    const url = new URL('https://edge.test/api/quiz/events?merchantSlug=store');
    const snapshot = {
      merchantId,
      merchantSlug: 'store',
      events: [],
      updatedAtMs: Date.now(),
    };
    const response = await handleEdgeEventsGet(
      new Request(url, { headers: { 'X-Baci-Quiz-Ticket': ticket } }),
      url,
      {
        ticketSecret: 'secret-123456',
        getCoordinatorStub: (key) => ({
          fetch: async (input) => {
            if (String(input).includes('/internal/control-state'))
              return Response.json({ deletedCustomerIds: [] });
            if (key.endsWith(merchantId)) return Response.json(snapshot);
            if (mode === 'upstream failure')
              return new Response('unavailable', { status: 502 });
            if (mode === 'transport failure') throw new Error('network');
            return mode === 'corrupt'
              ? new Response('{')
              : Response.json({ ...snapshot, merchantSlug: 'other' });
          },
        }),
        jsonResponse: (data, status, headers) =>
          Response.json(data, { status, headers }),
      }
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(
      getCachedRawSnapshot('events-snapshot:slug:store', Date.now())
    ).toBeUndefined();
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

  it('refuses to cache an absent coordinator as a clean revocation observation', async () => {
    const merchantId = '22222222-2222-4222-8222-222222222222';
    const url = new URL(
      `https://edge.test/api/quiz/events?merchantId=${merchantId}`
    );
    const ticket = await signAdmissionTicket(
      {
        merchantId,
        eventId: 'event',
        customerId: 'deleted-customer',
        userId: 'user',
        roomId: 'room',
        deviceHash: 'device',
        leaderboardUsername: 'Ada',
        expiresAtMs: Date.now() + 60_000,
      },
      'secret-123456'
    );
    const request = new Request(url, {
      headers: { 'X-Baci-Quiz-Ticket': ticket },
    });
    const read = vi.fn(async () => new Response(null, { status: 404 }));
    const schedule = vi.fn(async () =>
      Response.json({ merchantId, events: [], updatedAtMs: Date.now() })
    );
    const readEvents = () =>
      handleEdgeEventsGet(request, url, {
        ticketSecret: 'secret-123456',
        getCoordinatorStub: (key) => ({
          fetch: key === 'event' ? read : schedule,
        }),
        jsonResponse: (data, status, headers) =>
          Response.json(data, { status, headers }),
      });
    await expect(readEvents()).rejects.toMatchObject({
      status: 503,
      code: 'QUIZ_CONTROL_STATE_UNAVAILABLE',
    });
    expect(schedule).not.toHaveBeenCalled();

    read.mockResolvedValueOnce(
      Response.json({ deletedCustomerIds: ['deleted-customer'] })
    );
    await expect(readEvents()).rejects.toMatchObject({
      status: 403,
      code: 'QUIZ_CUSTOMER_DELETED',
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('returns admission metadata only for opted-in schedule requests', async () => {
    const nowMs = Date.now();
    const merchantId = '22222222-2222-4222-8222-222222222222';
    const eventId = '11111111-1111-4111-8111-111111111111';
    const ticket = await signAdmissionTicket(
      {
        merchantId,
        customerId: 'customer',
        userId: 'user',
        eventId,
        roomId: 'room',
        deviceHash: 'device',
        leaderboardUsername: 'Ada',
        expiresAtMs: nowMs + 60_000,
      },
      'secret-123456'
    );
    const url = new URL(
      `https://edge.test/api/quiz/events?merchantId=${merchantId}`
    );
    const deps = {
      ticketSecret: 'secret-123456',
      getCoordinatorStub: () => ({
        fetch: async (input: RequestInfo | URL) =>
          String(input).includes('/internal/control-state')
            ? Response.json({ deletedCustomerIds: [] })
            : Response.json({
                merchantId,
                updatedAtMs: nowMs,
                events: [
                  { id: eventId, status: 'active', edgeAdmissionEnabled: true },
                ],
              }),
      }),
      jsonResponse: (data: unknown, status?: number, headers?: HeadersInit) =>
        Response.json(data, { status, headers }),
    };
    for (const optIn of [false, true]) {
      const headers = {
        'X-Baci-Quiz-Ticket': ticket,
        ...(optIn ? { 'X-Baci-Quiz-Pass-Version': 'bqp1' } : {}),
      };
      const response = await handleEdgeEventsGet(
        new Request(url, { headers }),
        url,
        deps
      );
      expect(response.status).toBe(200);
      const { events } = (await response.json()) as {
        events: { edgeAdmissionEnabled?: boolean }[];
      };
      expect(events).toHaveLength(1);
      expect(events[0]?.edgeAdmissionEnabled).toBe(optIn ? true : undefined);
    }
  });
});
