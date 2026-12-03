import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COORD_SECRET,
  createInMemoryCoordinator,
  createInMemoryKv,
  EVENT_ID,
  MERCHANT_ID,
  makeDeps,
  snapshotBody,
  TICKET_SECRET,
} from '../test/fixtures/events-kv';
import {
  handleEdgeOffloadRoute,
  resetRawSnapshotCacheForTests,
} from './edge-offload-routes';
import { signAdmissionTicket } from './ticket';

describe('CoordinatorEventsSnapshotWriter publication', () => {
  beforeEach(resetRawSnapshotCacheForTests);
  it('retries a same-key rate limit during the original publication', async () => {
    const kv = createInMemoryKv();
    const put = vi.spyOn(kv, 'put').mockRejectedValueOnce({ status: 429 });
    const deps = makeDeps(kv, createInMemoryCoordinator(kv).getCoordinatorStub);
    const url = new URL('https://edge.example/api/quiz/admin/events-snapshot');
    const response = await handleEdgeOffloadRoute(
      new Request(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${COORD_SECRET}` },
        body: JSON.stringify(snapshotBody(Date.now(), 'Retry')),
      }),
      url,
      deps
    );
    expect(response?.status).toBe(200);
    expect(put).toHaveBeenCalledTimes(3);
    expect(put.mock.calls.every((call) => call[2]?.expirationTtl === 600)).toBe(
      true
    );
    expect(kv.store.size).toBe(2);
  });

  it('bounds repeated throttling and recovers the same revision on retry', async () => {
    vi.useFakeTimers();
    try {
      const kv = createInMemoryKv();
      const limit = new Error('KV PUT failed: 429 Too Many Requests');
      const put = vi
        .spyOn(kv, 'put')
        .mockRejectedValueOnce(limit)
        .mockRejectedValueOnce(limit);
      const coordinator = createInMemoryCoordinator(kv);
      const deps = makeDeps(kv, coordinator.getCoordinatorStub);
      const url = new URL(
        'https://edge.example/api/quiz/admin/events-snapshot'
      );
      const body = JSON.stringify(snapshotBody(Date.now(), 'Recover'));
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
      const failure = expect(publish()).rejects.toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(999);
      expect(
        put.mock.calls.filter(([key]) => key.endsWith(MERCHANT_ID))
      ).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1000);
      await failure;
      expect(
        put.mock.calls.filter(([key]) => key.endsWith(MERCHANT_ID))
      ).toHaveLength(2);
      expect((await publish())?.status).toBe(200);
      expect(kv.store.size).toBe(2);
    } finally {
      vi.useRealTimers();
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
    expect(JSON.parse(kv.store.get(slugKey) ?? 'null')).toMatchObject({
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
      JSON.parse(
        kv.store.get(`events-snapshot:id:${MERCHANT_ID}`) ?? 'null'
      ) as {
        sourceUpdatedAtMs: number;
      }
    ).toMatchObject({ sourceUpdatedAtMs: rev2 });
    expect(await kv.get('events-snapshot:slug:ogabassey', 'text')).toBeNull();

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
