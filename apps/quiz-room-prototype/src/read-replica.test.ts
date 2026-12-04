import { expect, it, vi } from 'vitest';
import { edgeReadCache } from './read-fanout';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      _ctx: unknown,
      readonly env: unknown
    ) {}
  },
}));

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

it('bounds stale coordinator data across replica and edge cache lifetimes', async ({
  onTestFinished,
}) => {
  let now = 10_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  onTestFinished(() => {
    clock.mockRestore();
    vi.unstubAllGlobals();
  });
  const { QuizReadReplicaDO } = await import('./read-replica');
  let blocked = false;
  const fetch = vi.fn(() => Promise.resolve(Response.json({ blocked })));
  const source = { idFromName: (id: string) => id, get: () => ({ fetch }) };
  const replica = new QuizReadReplicaDO(
    {} as never,
    { EVENT_COORDINATOR: source, LIVE_RANK_INDEX: source } as never
  );
  const replicaRead = async () =>
    (
      await replica.fetch(
        new Request('https://internal/read', {
          method: 'POST',
          body: JSON.stringify({ eventId: 'e', kind: 'control' }),
        })
      )
    ).json();
  const entries = new Map<string, { body: string; expires: number }>();
  vi.stubGlobal('caches', {
    open: () =>
      Promise.resolve({
        match: (key: string) => {
          const entry = entries.get(key);
          return Promise.resolve(
            entry && entry.expires > now ? new Response(entry.body) : undefined
          );
        },
        put: async (key: string, response: Response) => {
          const maxAge = Number(
            response.headers.get('Cache-Control')?.split('=')[1] ?? 0
          );
          entries.set(key, {
            body: await response.text(),
            expires: now + maxAge * 1_000,
          });
        },
      }),
  });
  const read = () =>
    edgeReadCache('https://quiz.test')('control:e', replicaRead);
  await expect(replicaRead()).resolves.toEqual({ blocked: false });
  blocked = true;
  now = 10_999;
  await expect(read()).resolves.toEqual({ blocked: false });
  now = 13_998;
  await expect(read()).resolves.toEqual({ blocked: false });
  now = 13_999;
  await expect(read()).resolves.toEqual({ blocked: true });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps control, standings and player buckets in distinct per-event lanes', async () => {
  const { readViaReplica } = await import('./read-replica');
  const idFromName = vi.fn((name: string) => name);
  const replica = {
    idFromName,
    get: () => ({ fetch: () => Promise.resolve(Response.json({})) }),
  };
  const env = {
    QUIZ_READ_REPLICA: replica,
    LIVE_RANK_INDEX: replica,
    EVENT_COORDINATOR: replica,
  } as never;
  await readViaReplica(env, { eventId: 'event-a', kind: 'control' });
  await readViaReplica(env, { eventId: 'event-a', kind: 'standings' });
  await readViaReplica(env, { eventId: 'event-b', kind: 'control' });
  await readViaReplica(env, {
    eventId: 'event-a',
    kind: 'positions',
    bucket: '123',
  });
  await readViaReplica(env, {
    eventId: 'event-a',
    kind: 'positions',
    bucket: '456',
  });
  expect(new Set(idFromName.mock.calls.flat()).size).toBe(5);
  expect(
    idFromName.mock.calls
      .slice(-2)
      .flat()
      .map((name) => JSON.parse(name))
  ).toEqual([
    ['event-a', 'positions', '123'],
    ['event-a', 'positions', '456'],
  ]);
});

it('uses one fallback replica lane for noncanonical position buckets without changing source keys', async () => {
  const { readViaReplica } = await import('./read-replica');
  const idFromName = vi.fn((name: string) => name);
  const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({})
  );
  const replica = { idFromName, get: () => ({ fetch }) };
  const env = { QUIZ_READ_REPLICA: replica } as never;
  for (const bucket of ['xy!', 'm', '💻👋🛒']) {
    await readViaReplica(env, { eventId: 'event', kind: 'positions', bucket });
  }
  expect(new Set(idFromName.mock.calls.flat()).size).toBe(1);
  expect(
    fetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)).bucket)
  ).toEqual(['xy!', 'm', '💻👋🛒']);
});
