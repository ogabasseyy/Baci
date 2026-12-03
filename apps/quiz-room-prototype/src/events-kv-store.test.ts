import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type CoordinatorEdgeInternalDeps,
  handleCoordinatorEdgeInternalRoute,
} from './coordinator-edge-internal';
import { CoordinatorEventsSnapshotWriter } from './coordinator-events-snapshot';
import {
  type EdgeOffloadRouteDeps,
  handleEdgeOffloadRoute,
  resetRawSnapshotCacheForTests,
} from './edge-offload-routes';
import {
  getEventsKvConfig,
  type QuizEventsKvNamespace,
  readEventsSnapshotFromKv,
} from './events-kv-store';
import { signAdmissionTicket } from './ticket';

const TICKET_SECRET = 'test-ticket-secret-32-chars-min!!';
const COORD_SECRET = 'test-coord-secret-32-chars-min!!!';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_MERCHANT_ID = '99999999-9999-4999-8999-999999999999';
const EVENT_ID = '11111111-1111-4111-8111-111111111111';

function createInMemoryKv(options?: { failKeyOnce?: string }) {
  const store = new Map<string, string>();
  let failedOnce = false;
  const kv: QuizEventsKvNamespace & { store: Map<string, string> } = {
    store,
    async get(key, _type) {
      const raw = store.get(key);
      return raw ? JSON.parse(raw) : null;
    },
    async put(key, value) {
      if (options?.failKeyOnce === key && !failedOnce) {
        failedOnce = true;
        throw new Error(`Simulated partial KV write failure for ${key}`);
      }
      store.set(key, value);
    },
  };
  return kv;
}

function createInMemoryCoordinator(
  kv: QuizEventsKvNamespace,
  deletedCustomerIds: string[] = []
) {
  const writers = new Map<string, CoordinatorEventsSnapshotWriter>();
  const storageByStub = new Map<string, Map<string, unknown>>();
  const stubCalls: Array<{ stubName: string; method: string; path: string }> =
    [];

  const getCoordinatorStub = (stubName: string) => {
    let mem = storageByStub.get(stubName);
    if (!mem) {
      mem = new Map<string, unknown>();
      storageByStub.set(stubName, mem);
    }
    const stubStorage = mem;
    const storage = {
      get: async <T>(key: string) => stubStorage.get(key) as T | undefined,
      put: async (key: string, value: unknown) => {
        stubStorage.set(key, value);
      },
      delete: async (key: string) => stubStorage.delete(key),
      getAlarm: async () => null,
      setAlarm: async () => undefined,
    };
    let writer = writers.get(stubName);
    if (!writer) {
      writer = new CoordinatorEventsSnapshotWriter(storage, stubName, kv);
      writers.set(stubName, writer);
    }
    const eventsSnapshotWriter = writer;
    return {
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(input, init);
        const url = new URL(req.url);
        stubCalls.push({ stubName, method: req.method, path: url.pathname });

        if (
          req.method === 'GET' &&
          url.pathname === '/internal/control-state'
        ) {
          return new Response(JSON.stringify({ deletedCustomerIds }), {
            status: 200,
          });
        }

        const internalRes = await handleCoordinatorEdgeInternalRoute(req, url, {
          engine: {} as CoordinatorEdgeInternalDeps['engine'],
          ensureAlarmForEvent: async () => undefined,
          storage,
          eventsSnapshotWriter,
          readJsonBody: async <T>(r: Request) => (await r.json()) as T,
          jsonResponse: (
            data: unknown,
            status = 200,
            headers?: Record<string, string>
          ) => new Response(JSON.stringify(data), { status, headers }),
        });
        return internalRes ?? new Response('Not found', { status: 404 });
      }) as typeof fetch,
    };
  };

  return { getCoordinatorStub, stubCalls, resetWriters: () => writers.clear() };
}

function makeDeps(
  kv: QuizEventsKvNamespace,
  getCoordinatorStub: EdgeOffloadRouteDeps['getCoordinatorStub']
): EdgeOffloadRouteDeps {
  return {
    getCoordinatorStub,
    getResultShardStub: () => ({
      fetch: (async () => new Response('ok')) as typeof fetch,
    }),
    readJsonBody: async <T>(r: Request) => (await r.json()) as T,
    jsonResponse: (data, status, headers) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      }),
    coordinatorSecret: COORD_SECRET,
    eventsKv: kv,
    ticketSecret: TICKET_SECRET,
  };
}

function snapshotBody(revMs: number, title: string) {
  return {
    merchantId: MERCHANT_ID,
    merchantSlug: 'ogabassey',
    sourceUpdatedAtMs: revMs,
    events: [
      {
        id: EVENT_ID,
        title,
        status: 'scheduled',
        startsAt: new Date(Date.now() + 60_000).toISOString(),
        endsAt: new Date(Date.now() + 600_000).toISOString(),
      },
    ],
  };
}

describe('PR 1: Authenticated GET /api/quiz/events KV schedule store', () => {
  beforeEach(() => {
    resetRawSnapshotCacheForTests();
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

  it('rejects malformed JSON and invalid snapshot records from KV', async () => {
    const kv = createInMemoryKv();
    const key = `events-snapshot:id:${MERCHANT_ID}`;
    const now = Date.now();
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
        status: 'not_found',
      });
    }
  });

  it('reseeds both aliases at the same revision after a namespace swap', async () => {
    const kv = createInMemoryKv();
    const deps = makeDeps(kv, createInMemoryCoordinator(kv).getCoordinatorStub);
    const url = new URL('https://edge.example/api/quiz/admin/events-snapshot');
    const body = JSON.stringify(snapshotBody(Date.now(), 'Reseed'));
    const publish = () =>
      handleEdgeOffloadRoute(
        new Request(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${COORD_SECRET}` },
          body,
        }),
        url,
        deps
      );
    await publish();
    kv.store.clear();
    await publish();
    expect(kv.store.size).toBe(2);
  });

  it('serializes overlapping writes to the slug alias', async () => {
    const kv = createInMemoryKv();
    const { getCoordinatorStub } = createInMemoryCoordinator(kv, []);
    const deps = makeDeps(kv, getCoordinatorStub);
    const slugKey = 'events-snapshot:slug:ogabassey';
    const rev1 = Date.now() - 10_000;
    const rev2 = rev1 + 1;
    const originalPut = kv.put;
    let notifyOlderPutStarted!: () => void;
    const olderPutStarted = new Promise<void>((resolve) => {
      notifyOlderPutStarted = resolve;
    });
    let finishOlderPut!: () => void;
    const olderPutCanFinish = new Promise<void>((resolve) => {
      finishOlderPut = resolve;
    });
    const slugWrites: number[] = [];
    kv.put = async (key, value) => {
      if (key === slugKey && JSON.parse(value).sourceUpdatedAtMs === rev1) {
        notifyOlderPutStarted();
        await olderPutCanFinish;
      }
      await originalPut(key, value);
      if (key === slugKey) slugWrites.push(JSON.parse(value).sourceUpdatedAtMs);
    };

    const publish = (rev: number, title: string) => {
      const url = new URL(
        'https://edge.example/api/quiz/admin/events-snapshot'
      );
      return handleEdgeOffloadRoute(
        new Request(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${COORD_SECRET}` },
          body: JSON.stringify(snapshotBody(rev, title)),
        }),
        url,
        deps
      );
    };

    const older = publish(rev1, 'Older');
    await olderPutStarted;
    const newer = publish(rev2, 'Newer');
    try {
      await vi.waitFor(() =>
        expect(kv.store.get(`events-snapshot:id:${MERCHANT_ID}`)).toContain(
          String(rev2)
        )
      );
      expect(slugWrites).toEqual([]);
    } finally {
      finishOlderPut();
      await Promise.all([older, newer]);
    }
    expect(slugWrites).toEqual([rev1, rev2]);
    expect(await kv.get(slugKey, 'json')).toMatchObject({
      sourceUpdatedAtMs: rev2,
    });
  });

  it('publishes the canonical slug when a late update carries an old alias', async () => {
    const kv = createInMemoryKv();
    const { getCoordinatorStub, stubCalls } = createInMemoryCoordinator(kv);
    const deps = makeDeps(kv, getCoordinatorStub);
    const url = new URL('https://edge.example/api/quiz/admin/events-snapshot');
    const publish = (body: ReturnType<typeof snapshotBody>) =>
      handleEdgeOffloadRoute(
        new Request(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${COORD_SECRET}` },
          body: JSON.stringify(body),
        }),
        url,
        deps
      );

    const revision = Date.now();
    await publish(snapshotBody(revision, 'Current'));
    const late = await publish({
      ...snapshotBody(revision - 10_000, 'Old'),
      merchantSlug: 'old-slug',
    });

    expect(await late?.json()).toMatchObject({
      applied: false,
      sourceUpdatedAtMs: revision,
    });
    expect(stubCalls.map(({ stubName }) => stubName)).not.toContain(
      'events-snapshot:slug:old-slug'
    );
  });

  it('converges both merchantId and merchantSlug KV keys monotonically on revision 2 across partial write failure, late revision 1, and retry', async () => {
    const kv = createInMemoryKv({
      failKeyOnce: 'events-snapshot:slug:ogabassey',
    });
    const { getCoordinatorStub, resetWriters } = createInMemoryCoordinator(kv);
    const deps = makeDeps(kv, getCoordinatorStub);
    const put = vi.spyOn(kv, 'put');
    const now = Date.now();
    const rev1 = now - 10_000;
    const rev2 = now;

    const postSnapshot = (rev: number, title: string) => {
      const req = new Request(
        'https://edge.example/api/quiz/admin/events-snapshot',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${COORD_SECRET}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(snapshotBody(rev, title)),
        }
      );
      return handleEdgeOffloadRoute(req, new URL(req.url), deps);
    };

    // 1. Publish revision 2 -> partial KV write (merchantId succeeds, slug throws once)
    await expect(postSnapshot(rev2, 'Quiz Rev 2')).rejects.toMatchObject({
      code: 'QUIZ_SNAPSHOT_MIRROR_FAILED',
      status: 503,
    });
    expect(
      (await kv.get(`events-snapshot:id:${MERCHANT_ID}`, 'json')) as {
        sourceUpdatedAtMs: number;
      }
    ).toMatchObject({ sourceUpdatedAtMs: rev2 });
    expect(await kv.get('events-snapshot:slug:ogabassey', 'json')).toBeNull();

    resetWriters();

    // 2. Deliver revision 1 late -> must NEVER roll merchantId back or write rev 1 to slug!
    const lateRes = await postSnapshot(rev1, 'Quiz Rev 1');
    expect(lateRes?.status).toBe(200);

    // 3. Retry the interrupted revision 2 write -> both lookups converge on revision 2!
    const retryRes = await postSnapshot(rev2, 'Quiz Rev 2');
    expect(retryRes?.status).toBe(200);
    expect(put.mock.calls.map(([key]) => key)).toEqual([
      `events-snapshot:id:${MERCHANT_ID}`,
      'events-snapshot:slug:ogabassey',
      'events-snapshot:slug:ogabassey',
    ]);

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
    resetRawSnapshotCacheForTests();

    const byIdUrl = new URL(
      `https://edge.example/api/quiz/events?merchantId=${MERCHANT_ID}`
    );
    const bySlugUrl = new URL(
      'https://edge.example/api/quiz/events?merchantSlug=ogabassey'
    );
    const [byIdRes, bySlugRes] = await Promise.all([
      handleEdgeOffloadRoute(
        new Request(byIdUrl, {
          headers: { 'X-Baci-Quiz-Ticket': validTicket },
        }),
        byIdUrl,
        deps
      ),
      handleEdgeOffloadRoute(
        new Request(bySlugUrl, {
          headers: { 'X-Baci-Quiz-Ticket': validTicket },
        }),
        bySlugUrl,
        deps
      ),
    ]);

    const byIdBody = (await byIdRes?.json()) as {
      events: Array<{ title: string }>;
    };
    const bySlugBody = (await bySlugRes?.json()) as {
      events: Array<{ title: string }>;
    };
    expect(byIdBody.events[0]?.title).toBe('Quiz Rev 2');
    expect(bySlugBody.events[0]?.title).toBe('Quiz Rev 2');
  });
});
