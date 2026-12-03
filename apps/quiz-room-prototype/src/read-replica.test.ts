import { expect, it, vi } from 'vitest';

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
