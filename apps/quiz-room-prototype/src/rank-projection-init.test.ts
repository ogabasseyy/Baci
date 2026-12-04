import { expect, it, vi } from 'vitest';
import worker from './index';
import { buildEventConfig } from './room-gameplay.test-support';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

it.each([
  'returned 503',
  'rejected stub',
])('retries only the rank projection after committed room initialization (%s)', async (failure) => {
  const config = await buildEventConfig();
  const roomIds = [`${config.eventId}:room-0000`];
  const coordinator = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ status: 'reserved', provisioningEpoch: 1 })
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ status: 'already_frozen' }));
  const room = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  const rank = vi.fn();
  if (failure === 'rejected stub')
    rank.mockRejectedValueOnce(new Error('rank unavailable'));
  else rank.mockResolvedValueOnce(new Response(null, { status: 503 }));
  rank.mockResolvedValueOnce(new Response(null, { status: 204 }));

  function namespace(fetch: typeof room) {
    return { idFromName: (name: string) => name, get: () => ({ fetch }) };
  }

  const env = {
    QUIZ_INTERNAL_COORDINATOR_SECRET: 'local-init-shared-secret',
    EVENT_COORDINATOR: namespace(coordinator),
    QUIZ_ROOM: namespace(room),
    LIVE_RANK_INDEX: namespace(rank),
    QUIZ_PUBLISHED_RANK_REPLICA: namespace(vi.fn()),
    QUIZ_PUBLISHED_RANK_READS_ENABLED: 'true',
  };
  const init = () =>
    worker.fetch(
      new Request('https://quiz.test/api/quiz/admin/init-rooms', {
        method: 'POST',
        headers: { Authorization: 'Bearer local-init-shared-secret' },
        body: JSON.stringify({ config, roomIds }),
      }),
      env as never
    );

  const first = await init();
  expect(first.status).toBe(503);
  expect(await first.json()).toMatchObject({
    code: 'QUIZ_RANK_PROJECTION_PENDING',
  });
  const retry = await init();
  expect(retry.status).toBe(200);
  expect(await retry.json()).toEqual({
    ok: true,
    eventId: config.eventId,
    roomCount: 1,
  });
  expect(room).toHaveBeenCalledTimes(1);
  expect(rank).toHaveBeenCalledTimes(2);
  expect(rank.mock.calls[0]).toEqual(rank.mock.calls[1]);
  expect(JSON.parse(String(rank.mock.calls[0]?.[1]?.body))).toEqual({
    eventId: config.eventId,
    merchantId: config.merchantId,
    startsAtMs: config.startsAtMs,
    endsAtMs: config.endsAtMs,
  });
});
