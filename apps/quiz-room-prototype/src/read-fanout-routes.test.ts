import { expect, it, vi } from 'vitest';
import { createEmptyControlState } from './control-state';
import { readLiveFanout } from './read-fanout';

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
    QUIZ_PUBLISHED_RANK_REPLICA: ns(
      vi.fn().mockResolvedValue(new Response(null, { status: 404 }))
    ),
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
    const read = async (i: number, scopedEvent?: string) => {
      const jwt = await signBearerJwt(
        {
          sub: `u${i}`,
          merchantId,
          customerId: `c${i}`,
          eventId: scopedEvent,
          exp: Math.floor(Date.now() / 1000) + 60,
        },
        secret
      );
      return worker.fetch(
        new Request(url, { headers: { Authorization: `Bearer ${jwt}` } }),
        env as never
      );
    };
    expect((await read(0, 'other-event')).status).toBe(403);
    expect(rank).not.toHaveBeenCalled();
    const first = await read(0, eventId);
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
      loadStandings: load,
      loadPositions: load,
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
      loadStandings: load,
      loadPositions: load,
    })
  ).rejects.toMatchObject({ status: 503 });
  expect(load).not.toHaveBeenCalled();
});

it('does not expose an unexpected upstream failure in a fanout response', async () => {
  const { default: worker } = await import('./index');
  const fetch = vi
    .fn()
    .mockRejectedValue(new Error('private upstream diagnostics'));
  const res = await worker.fetch(
    new Request('https://quiz.test/api/quiz/events/example/status'),
    {
      EVENT_COORDINATOR: {
        idFromName: (id: string) => id,
        get: () => ({ fetch }),
      },
    } as never
  );
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({
    error: 'Unexpected quiz worker error',
    code: 'QUIZ_INTERNAL_ERROR',
  });
});
