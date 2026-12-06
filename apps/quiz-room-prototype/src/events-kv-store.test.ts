import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COORD_SECRET,
  createInMemoryCoordinator,
  createInMemoryKv,
  EVENT_ID,
  MERCHANT_ID,
  makeDeps,
  OTHER_MERCHANT_ID,
  snapshotBody,
  TICKET_SECRET,
} from '../test/fixtures/events-kv';
import {
  handleEdgeOffloadRoute,
  resetRawSnapshotCacheForTests,
} from './edge-offload-routes';
import { getEventsKvConfig, readEventsSnapshotFromKv } from './events-kv-store';
import { signAdmissionTicket } from './ticket';

describe('PR 1: Authenticated GET /api/quiz/events KV schedule store', () => {
  beforeEach(() => {
    resetRawSnapshotCacheForTests();
  });

  it('reports recurring misconfiguration without logging each request', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      const env = { QUIZ_EVENTS_KV_READ_ENABLED: 'true' };
      getEventsKvConfig(env);
      getEventsKvConfig(env);
      expect(warn).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(300_000);
      getEventsKvConfig(env);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      warn.mockRestore();
    }
  });

  it('keeps coordinator reads and writes available when the namespace binding is absent', () => {
    expect(
      getEventsKvConfig({
        QUIZ_EVENTS_KV_MIRROR_ENABLED: 'true',
        QUIZ_EVENTS_KV_READ_ENABLED: 'true',
      })
    ).toEqual({ mirrorEnabled: false, mirrorKv: undefined, readKv: undefined });
  });

  it.each([
    { mirrorEnabled: false, readEnabled: false, readsKv: false },
    { mirrorEnabled: true, readEnabled: false, readsKv: false },
    { mirrorEnabled: false, readEnabled: true, readsKv: false },
    { mirrorEnabled: true, readEnabled: true, readsKv: true },
  ])('configures mirror and reads independently for $mirrorEnabled/$readEnabled', ({
    mirrorEnabled,
    readEnabled,
    readsKv,
  }) => {
    const kv = createInMemoryKv();
    const config = getEventsKvConfig({
      QUIZ_EDGE_CONFIG_KV: kv,
      QUIZ_EVENTS_KV_MIRROR_ENABLED: String(mirrorEnabled),
      QUIZ_EVENTS_KV_READ_ENABLED: String(readEnabled),
    });

    expect(config.mirrorEnabled).toBe(mirrorEnabled);
    expect(config.mirrorKv).toBe(mirrorEnabled ? kv : undefined);
    expect(config.readKv).toBe(readsKv ? kv : undefined);
  });

  it('preserves cold-cache auth checks (missing ticket 401, wrong merchant 403, deleted customer 403) and serves valid readers with 0 coordinator schedule calls', async () => {
    const kv = createInMemoryKv();
    const { getCoordinatorStub, stubCalls } = createInMemoryCoordinator(kv, [
      'cust-deleted',
    ]);
    const deps = makeDeps(kv, getCoordinatorStub);

    const publishReq = new Request(
      'https://edge.example/api/quiz/admin/events-snapshot',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${COORD_SECRET}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(snapshotBody(Date.now(), 'Live Quiz Rev 1')),
      }
    );
    const publishRes = await handleEdgeOffloadRoute(
      publishReq,
      new URL(publishReq.url),
      deps
    );
    expect(publishRes?.status).toBe(200);

    // Clear recorded calls and isolate cache so every GET below is cold-cache.
    stubCalls.length = 0;
    resetRawSnapshotCacheForTests();

    const eventsUrl = new URL(
      `https://edge.example/api/quiz/events?merchantId=${MERCHANT_ID}`
    );

    // 1. Missing ticket -> 401
    await expect(
      handleEdgeOffloadRoute(new Request(eventsUrl), eventsUrl, deps)
    ).rejects.toMatchObject({ code: 'QUIZ_AUTH_REQUIRED', status: 401 });

    // 2. Wrong-merchant ticket -> 403
    const wrongMerchantTicket = await signAdmissionTicket(
      {
        userId: 'user-other',
        customerId: 'cust-other',
        merchantId: OTHER_MERCHANT_ID,
        eventId: EVENT_ID,
        roomId: 'room-0001',
        deviceHash: 'd'.repeat(64),
        leaderboardUsername: 'Other',
        expiresAtMs: Date.now() + 60_000,
      },
      TICKET_SECRET
    );
    resetRawSnapshotCacheForTests();
    await expect(
      handleEdgeOffloadRoute(
        new Request(eventsUrl, {
          headers: { 'X-Baci-Quiz-Ticket': wrongMerchantTicket },
        }),
        eventsUrl,
        deps
      )
    ).rejects.toMatchObject({ code: 'QUIZ_FORBIDDEN', status: 403 });

    // 3. Deleted customer -> 403
    const deletedTicket = await signAdmissionTicket(
      {
        userId: 'user-del',
        customerId: 'cust-deleted',
        merchantId: MERCHANT_ID,
        eventId: EVENT_ID,
        roomId: 'room-0001',
        deviceHash: 'd'.repeat(64),
        leaderboardUsername: 'Deleted',
        expiresAtMs: Date.now() + 60_000,
      },
      TICKET_SECRET
    );
    resetRawSnapshotCacheForTests();
    await expect(
      handleEdgeOffloadRoute(
        new Request(eventsUrl, {
          headers: { 'X-Baci-Quiz-Ticket': deletedTicket },
        }),
        eventsUrl,
        deps
      )
    ).rejects.toMatchObject({ code: 'QUIZ_CUSTOMER_DELETED', status: 403 });

    // 4. Valid cold-cache ticket -> 200, Cache-Control: no-store, 0 DO calls for schedule lookup
    const validTicket = await signAdmissionTicket(
      {
        userId: 'user-ok',
        customerId: 'cust-ok',
        merchantId: MERCHANT_ID,
        eventId: EVENT_ID,
        roomId: 'room-0001',
        deviceHash: 'd'.repeat(64),
        leaderboardUsername: 'Ada',
        expiresAtMs: Date.now() + 60_000,
      },
      TICKET_SECRET
    );
    stubCalls.length = 0;
    resetRawSnapshotCacheForTests();

    const okRes = await handleEdgeOffloadRoute(
      new Request(eventsUrl, {
        headers: { 'X-Baci-Quiz-Ticket': validTicket },
      }),
      eventsUrl,
      deps
    );
    expect(okRes?.status).toBe(200);
    expect(okRes?.headers.get('Cache-Control')).toBe('no-store');
    const body = (await okRes?.json()) as { events: Array<{ title: string }> };
    expect(body.events[0]?.title).toBe('Live Quiz Rev 1');
    // Zero EventCoordinatorDO calls for schedule retrieval!
    const scheduleDoCalls = stubCalls.filter((c) =>
      c.stubName.startsWith('events-snapshot:')
    );
    expect(scheduleDoCalls).toHaveLength(0);

    // Cold regional misses must also respect the zero-coordinator budget.
    resetRawSnapshotCacheForTests();
    kv.store.clear();
    const miss = await handleEdgeOffloadRoute(
      new Request(eventsUrl, {
        headers: { 'X-Baci-Quiz-Ticket': validTicket },
      }),
      eventsUrl,
      deps
    );
    expect(miss?.status).toBe(404);
    expect(miss?.headers.get('Retry-After')).toBe('60');
    expect(
      stubCalls.filter((c) => c.stubName.startsWith('events-snapshot:'))
    ).toHaveLength(0);

    vi.spyOn(kv, 'get').mockRejectedValueOnce(
      new Error('transport interrupted')
    );
    const outage = await handleEdgeOffloadRoute(
      new Request(eventsUrl, {
        headers: { 'X-Baci-Quiz-Ticket': validTicket },
      }),
      eventsUrl,
      deps
    );
    expect(outage?.status).toBe(503);
    expect(outage?.headers.get('Retry-After')).toBe('60');
    expect(outage?.headers.get('Cache-Control')).toBe('no-store');
    expect(
      stubCalls.filter((c) => c.stubName.startsWith('events-snapshot:'))
    ).toHaveLength(0);
    const missingOnCoordinator = await handleEdgeOffloadRoute(
      new Request(eventsUrl, {
        headers: { 'X-Baci-Quiz-Ticket': validTicket },
      }),
      eventsUrl,
      {
        ...deps,
        eventsKv: undefined,
        getCoordinatorStub: () => ({
          fetch: async () => new Response('missing', { status: 404 }),
        }),
      }
    );
    expect(missingOnCoordinator?.status).toBe(404);
    expect(
      missingOnCoordinator?.headers.get('Access-Control-Expose-Headers')
    ).toBe('Retry-After');
    expect(missingOnCoordinator?.headers.get('Retry-After')).toBe('60');
    expect(missingOnCoordinator?.headers.get('Cache-Control')).toBe('no-store');
    // During seeding only the coordinator writes to KV. Reads still use DO.
    stubCalls.length = 0;
    resetRawSnapshotCacheForTests();
    const seedRes = await handleEdgeOffloadRoute(
      new Request(eventsUrl, {
        headers: { 'X-Baci-Quiz-Ticket': validTicket },
      }),
      eventsUrl,
      { ...deps, eventsKv: undefined }
    );
    expect(seedRes?.status).toBe(200);
    expect(seedRes?.headers.get('X-Baci-Quiz-Snapshot-Version')).toBe(
      okRes?.headers.get('X-Baci-Quiz-Snapshot-Version')
    );
    expect(stubCalls).toContainEqual({
      stubName: `events-snapshot:id:${MERCHANT_ID}`,
      method: 'GET',
      path: '/internal/events-snapshot-raw',
    });
  });

  it('distinguishes transport failures from JSON decoding errors', async () => {
    const kv = createInMemoryKv();
    const key = `events-snapshot:id:${MERCHANT_ID}`;
    const get = vi
      .spyOn(kv, 'get')
      .mockRejectedValueOnce(new SyntaxError('binding failure'));
    await expect(
      readEventsSnapshotFromKv(kv, key, Date.now())
    ).resolves.toEqual({ status: 'unavailable' });
    expect(get).toHaveBeenCalledWith(key, 'text');
  });
  it('rejects malformed JSON and invalid snapshot records from KV', async () => {
    const kv = createInMemoryKv();
    const key = `events-snapshot:id:${MERCHANT_ID}`;
    const now = Date.now();
    expect(await readEventsSnapshotFromKv(kv, key, now)).toEqual({
      status: 'not_found',
    });
    for (const value of [
      '{',
      JSON.stringify({
        ...snapshotBody(now, 'Invalid'),
        updatedAtMs: now,
        events: [null],
      }),
    ]) {
      kv.store.set(key, value);
      await expect(readEventsSnapshotFromKv(kv, key, now)).resolves.toEqual({
        status: 'invalid',
      });
    }
  });
});
