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
