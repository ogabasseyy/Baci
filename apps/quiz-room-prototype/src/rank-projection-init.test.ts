import { expect, it, vi } from 'vitest';
import worker, { LiveRankIndexDO } from './index';
import { LiveRankIndexEngine } from './live-rank';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { buildEventConfig } from './room-gameplay.test-support';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

it.each([
  { enabled: true, failure: 'returned 503' },
  { enabled: true, failure: 'rejected stub' },
  { enabled: false, failure: 'rejected stub' },
  { enabled: false, failure: null },
])('initializes the rank tenant independently of publication ($enabled, $failure)', async ({
  enabled,
  failure,
}) => {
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
  const storage = new NodeSqliteAdapter(':memory:');
  const engine = new LiveRankIndexEngine({ storage });
  const schedule = vi.fn().mockResolvedValue(undefined);
  const rankIndex: LiveRankIndexDO = Object.assign(
    Object.create(LiveRankIndexDO.prototype),
    { engine, projection: enabled ? { schedule } : undefined }
  );
  const rank = vi.fn((url: string, init: RequestInit) =>
    rankIndex.fetch(new Request(url, init))
  );
  if (failure === 'rejected stub')
    rank.mockRejectedValueOnce(new Error('rank unavailable'));
  if (failure === 'returned 503')
    rank.mockResolvedValueOnce(new Response(null, { status: 503 }));

  function namespace(fetch: typeof room) {
    return { idFromName: (name: string) => name, get: () => ({ fetch }) };
  }

  const env = {
    QUIZ_INTERNAL_COORDINATOR_SECRET: 'local-init-shared-secret',
    EVENT_COORDINATOR: namespace(coordinator),
    QUIZ_ROOM: namespace(room),
    LIVE_RANK_INDEX: namespace(rank),
    QUIZ_PUBLISHED_RANK_REPLICA: namespace(vi.fn()),
    QUIZ_PUBLISHED_RANK_READS_ENABLED: String(enabled),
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

  const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    let result = await init();
    if (failure) {
      expect(result.status).toBe(503);
      expect(result.headers.get('Retry-After')).toBe('5');
      expect(result.headers.get('Cache-Control')).toBe('no-store');
      expect(await result.json()).toMatchObject({
        code: 'QUIZ_RANK_PROJECTION_PENDING',
      });
      result = await init();
      expect(rank.mock.calls[0]).toEqual(rank.mock.calls[1]);
    }
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      ok: true,
      eventId: config.eventId,
      roomCount: 1,
    });
    if (failure) {
      expect(diagnostic.mock.calls).toEqual([
        [
          '[quiz] Rank initialization awaiting retry',
          {
            eventId: config.eventId,
            stage: 'initialize-rank',
            ...(failure === 'returned 503'
              ? { status: 503 }
              : { failure: 'transport' }),
          },
        ],
      ]);
    } else {
      expect(diagnostic).not.toHaveBeenCalled();
    }
    expect(room).toHaveBeenCalledTimes(1);
    expect(rank).toHaveBeenCalledTimes(failure ? 2 : 1);
    expect(schedule).toHaveBeenCalledTimes(enabled ? 1 : 0);
    await expect(
      engine.getSharedStandings(config.eventId)
    ).resolves.toMatchObject({
      merchantId: config.merchantId,
      participantCount: 0,
    });
    expect(JSON.parse(String(rank.mock.calls[0]?.[1]?.body))).toEqual({
      eventId: config.eventId,
      merchantId: config.merchantId,
      startsAtMs: config.startsAtMs,
      endsAtMs: config.endsAtMs,
    });
  } finally {
    diagnostic.mockRestore();
    storage.close();
  }
});

it.each([
  { startsAtMs: 2, endsAtMs: 1 },
  { startsAtMs: 1, endsAtMs: 1 },
  { startsAtMs: 1, endsAtMs: '2' },
  { startsAtMs: 1, endsAtMs: null },
])('rejects malformed internal projection timing before writing tenant or alarm ($startsAtMs, $endsAtMs)', async (timing) => {
  const initializeEventTenant = vi.fn();
  const schedule = vi.fn();
  const rank: LiveRankIndexDO = Object.assign(
    Object.create(LiveRankIndexDO.prototype),
    { engine: { initializeEventTenant }, projection: { schedule } }
  );
  const result = await rank.fetch(
    new Request('https://rank.internal/internal/start-projection', {
      method: 'POST',
      body: JSON.stringify({
        eventId: 'event',
        merchantId: 'merchant',
        ...timing,
      }),
    })
  );
  expect(result.status).toBe(400);
  expect(initializeEventTenant).not.toHaveBeenCalled();
  expect(schedule).not.toHaveBeenCalled();
});
