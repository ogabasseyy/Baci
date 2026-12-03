import { describe, expect, it, vi } from 'vitest';
import { createEmptyControlState } from './control-state';
import { sha256Hex } from './crypto';
import { readLiveFanout } from './read-fanout';

describe('live standings fanout', () => {
  it('shares one warm top 100 and returns only each authenticated reader’s position', async () => {
    const control = createEmptyControlState(Date.now());
    const row = {
      displayName: 'Top',
      rank: 1,
      score: 10,
      status: 'submitted',
      submittedAt: null,
      totalTimeSeconds: 1,
    };
    const top100 = await Promise.all(
      Array.from({ length: 100 }, async (_, i) => ({
        match: await sha256Hex(JSON.stringify(['event', `c${i}`])),
        entry: { ...row, rank: i + 1 },
      }))
    );
    const outside = { ...row, displayName: 'Outside', rank: 101 };
    const load = vi.fn(async (path: string) =>
      path === 'standings'
        ? { merchantId: 'merchant', version: 2, participantCount: 101, top100 }
        : {
            version: 2,
            players: [
              {
                match: await sha256Hex(JSON.stringify(['event', 'c100'])),
                entry: outside,
              },
            ],
          }
    );
    const cache = new Map<string, unknown>();
    const cached = async <T>(key: string, fill: () => Promise<T>) => {
      if (!cache.has(key)) cache.set(key, await fill());
      return cache.get(key) as T;
    };
    const read = (customerId: string) =>
      readLiveFanout({
        eventId: 'event',
        merchantId: 'merchant',
        customerId,
        userId: 'user',
        control,
        cached,
        load,
      });
    expect(await read('c0')).toMatchObject({
      entries: [
        expect.objectContaining({ isCurrentCustomer: true }),
        ...Array.from({ length: 99 }, () =>
          expect.objectContaining({ isCurrentCustomer: false })
        ),
      ],
      currentPlayer: null,
    });
    const second = await read('c100');
    expect(second.entries.every((x) => !x.isCurrentCustomer)).toBe(true);
    expect(second.currentPlayer).toEqual({
      ...outside,
      isCurrentCustomer: true,
    });
    expect(load.mock.calls.filter(([p]) => p === 'standings')).toHaveLength(1);
    control.deletedCustomerIds = ['c100'];
    await expect(read('c100')).rejects.toMatchObject({ status: 403 });
    control.deletedCustomerIds = [];
    control.blockedCustomerKeys = ['event:c100'];
    await expect(read('c100')).rejects.toMatchObject({ status: 403 });
  });
});

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      _ctx: unknown,
      readonly env: unknown
    ) {}
  },
}));

it('authenticates each warm Worker read and projects real SQLite standings through the cache', async () => {
  const { default: worker } = await import('./index');
  const { LiveRankIndexEngine } = await import('./live-rank');
  const { NodeSqliteAdapter } = await import('./node-sqlite-adapter');
  const { signBearerJwt } = await import('./ticket');
  const storage = new NodeSqliteAdapter();
  const engine = new LiveRankIndexEngine({ storage });
  const eventId = 'edge-read';
  const merchantId = 'tenant';
  const control = createEmptyControlState(Date.now());
  const vals = new Map<string, string>();
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (k: string) =>
        vals.has(k) ? new Response(vals.get(k)) : undefined,
      put: async (k: string, r: Response) => {
        vals.set(k, await r.text());
      },
    }),
  });
  const ns = (fetch: ReturnType<typeof vi.fn>) => ({
    idFromName: (id: string) => id,
    get: () => ({ fetch }),
  });
  const coordinator = vi.fn(async () => Response.json(control));
  const rank = vi.fn(async (input: string, init: RequestInit) => {
    const { bucket, version } = JSON.parse(String(init.body));
    return Response.json(
      input.endsWith('/standings')
        ? await engine.getSharedStandings(eventId)
        : await engine.getPositionBucket(eventId, bucket, version)
    );
  });
  const secret = 'local-read-secret';
  const env = {
    QUIZ_JWT_SECRET: secret,
    EVENT_COORDINATOR: ns(coordinator),
    LIVE_RANK_INDEX: ns(rank),
  };
  try {
    engine.recordSubmissionsBatch(
      Array.from({ length: 101 }, (_, i) => ({
        eventId,
        merchantId,
        attemptId: `a${i}`,
        customerId: `c${i}`,
        userId: `u${i}`,
        leaderboardUsername: `Player ${i}`,
        score: 101 - i,
        elapsedMs: 50,
        submittedAtMs: i,
        attemptStatus: 'submitted' as const,
      })),
      Date.now()
    );
    const url = `https://quiz.test/api/quiz/leaderboard/live?eventId=${eventId}`;
    const read = async (i: number) => {
      const jwt = await signBearerJwt(
        {
          sub: `u${i}`,
          merchantId,
          customerId: `c${i}`,
          exp: Math.floor(Date.now() / 1000) + 60,
        },
        secret
      );
      return worker.fetch(
        new Request(url, { headers: { Authorization: `Bearer ${jwt}` } }),
        env as never
      );
    };
    const first = await read(0);
    expect(first.headers.get('cache-control')).toContain('no-store');
    expect(await first.json()).toMatchObject({
      entries: expect.arrayContaining([
        expect.objectContaining({ rank: 1, isCurrentCustomer: true }),
      ]),
      currentPlayer: null,
    });
    // The unpublished better attempt cannot affect rank 101 in the current snapshot.
    engine.recordSubmission({
      eventId,
      merchantId,
      attemptId: 'better',
      customerId: 'c100',
      userId: 'u100',
      leaderboardUsername: 'Future',
      score: 999,
      elapsedMs: 1,
      submittedAtMs: 200,
      attemptStatus: 'submitted',
    });
    const second = await read(100);
    const body = (await second.json()) as {
      entries: { isCurrentCustomer: boolean }[];
      currentPlayer: unknown;
    };
    expect(body.entries.filter((row) => row.isCurrentCustomer)).toEqual([]);
    expect(body.currentPlayer).toMatchObject({
      rank: 101,
      isCurrentCustomer: true,
      displayName: 'Player 100',
    });
    expect(JSON.stringify(body)).not.toContain('"match"');
    expect((await worker.fetch(new Request(url), env as never)).status).toBe(
      401
    );
    expect(
      (
        await worker.fetch(
          new Request('https://quiz.test/api/quiz/events/edge-read/status'),
          env as never
        )
      ).status
    ).toBe(200);
    // A legacy database may restart after the improved submission and before
    // publication. Its locator migration must also use the older range blob.
    storage.exec('DROP TABLE live_published_locators');
    const restarted = new LiveRankIndexEngine({ storage });
    const version = restarted.getPublishedManifest(eventId)?.version ?? 0;
    expect(
      (await restarted.getPositionBucket(eventId, '100', version)).players[0]
        ?.entry.rank
    ).toBe(101);
    restarted.publishSnapshot(eventId);
    expect(restarted.getPlayerPosition(eventId, 'c100')?.rank).toBe(1);
    expect(coordinator).toHaveBeenCalledTimes(1);
    expect(rank).toHaveBeenCalledTimes(2);
  } finally {
    storage.close();
    vi.unstubAllGlobals();
  }
});

it('collapses simultaneous cold reads for the same replica and retries origin failures', async ({
  onTestFinished,
}) => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
  onTestFinished(() => clock.mockRestore());
  const { QuizReadReplicaDO } = await import('./read-replica');
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('{}', { status: 503 }))
    .mockImplementation(async () => Response.json({ ok: true }));
  const source = { idFromName: (id: string) => id, get: () => ({ fetch }) };
  const replica = new QuizReadReplicaDO(
    {} as never,
    { EVENT_COORDINATOR: source, LIVE_RANK_INDEX: source } as never
  );
  const request = () =>
    new Request('https://internal/read', {
      method: 'POST',
      body: JSON.stringify({ eventId: 'e', kind: 'control' }),
    });
  expect((await replica.fetch(request())).status).toBe(503);
  const readers = await Promise.all(
    Array.from({ length: 32 }, () => replica.fetch(request()))
  );
  expect(await Promise.all(readers.map((r) => r.json()))).toEqual(
    Array.from({ length: 32 }, () => ({ ok: true }))
  );
  expect(fetch).toHaveBeenCalledTimes(2);
  expect((await replica.fetch(request())).status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(2);
  clock.mockReturnValue(2000);
  expect((await replica.fetch(request())).status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('requires an active enrolled event’s upstream confirmation and preserves terminal public status', async () => {
  const { default: worker } = await import('./index');
  const now = Date.now();
  const state = {
    ...createEmptyControlState(now),
    sourceControlRequired: true,
    sourceConfirmedAtMs: undefined as number | undefined,
  };
  const env = {
    EVENT_COORDINATOR: {
      idFromName: (id: string) => id,
      get: () => ({ fetch: () => Promise.resolve(Response.json(state)) }),
    },
  };
  const get = () =>
    worker.fetch(
      new Request('https://quiz.test/api/quiz/events/example/status'),
      env as never
    );
  expect((await get()).status).toBe(503);
  state.sourceConfirmedAtMs = now - 90_000;
  expect((await get()).status).toBe(503);
  state.publishedEvents = {
    example: { eventStatus: 'completed', publishedAtMs: now - 180_000 },
  };
  const completed = await get();
  expect(completed.status).toBe(200);
  expect(await completed.json()).toMatchObject({ status: 'completed' });
  state.cancelledEvents = { example: { cancelledAtMs: now - 180_000 } };
  expect(await (await get()).json()).toMatchObject({ status: 'cancelled' });
  const load = vi.fn();
  await expect(
    readLiveFanout({
      eventId: 'example',
      merchantId: 'm',
      userId: 'u',
      customerId: 'c',
      control: { ...state, updatedAtMs: now - 120_000 },
      cached: (_, fill) => fill(),
      load,
    })
  ).resolves.toEqual({
    status: 'unavailable',
    entries: [],
    participantCount: 0,
    currentPlayer: null,
  });

  await expect(
    readLiveFanout({
      eventId: 'example',
      merchantId: 'm',
      userId: 'u',
      customerId: 'c',
      control: { ...state, cancelledEvents: {}, publishedEvents: {} },
      cached: (_, fill) => fill(),
      load,
    })
  ).rejects.toMatchObject({ status: 503 });
  expect(load).not.toHaveBeenCalled();
});

it.each([
  false,
  true,
])('keeps published ranges and player locators consistent after rollback (atomic batch: %s)', async (atomicBatch) => {
  const { LiveRankIndexEngine } = await import('./live-rank');
  const { NodeSqliteAdapter } = await import('./node-sqlite-adapter');
  const storage = new NodeSqliteAdapter();
  const engine = new LiveRankIndexEngine({ storage });
  const submission = {
    eventId: 'rollback',
    merchantId: 'merchant',
    attemptId: 'attempt',
    customerId: 'customer',
    userId: 'user',
    leaderboardUsername: 'Player',
    score: 1,
    elapsedMs: 50,
    submittedAtMs: 1000,
    attemptStatus: 'submitted' as const,
  };

  try {
    engine.getPublishedManifest(submission.eventId);
    if (!atomicBatch) engine.recordSubmission(submission);
    storage.exec(`
        CREATE TRIGGER reject_manifest BEFORE INSERT ON live_rank_manifest
        BEGIN SELECT RAISE(ABORT, 'manifest write failed'); END
      `);
    expect(() =>
      atomicBatch
        ? engine.recordSubmissionsBatch([submission], 1000)
        : engine.publishSnapshot(submission.eventId, 1000)
    ).toThrow('manifest write failed');
    expect(
      engine.getPlayerPosition(submission.eventId, submission.customerId)
    ).toBeNull();
    storage.exec('DROP TRIGGER reject_manifest');
    expect(engine.publishSnapshot(submission.eventId, 2000).totalEntries).toBe(
      atomicBatch ? 0 : 1
    );
    if (atomicBatch) {
      expect(
        engine.recordSubmissionsBatch([submission], 2000).acceptedCount
      ).toBe(1);
    }
    expect(
      engine.getPlayerPosition(submission.eventId, submission.customerId)
    ).toMatchObject({ rank: 1 });
  } finally {
    storage.close();
  }
});
