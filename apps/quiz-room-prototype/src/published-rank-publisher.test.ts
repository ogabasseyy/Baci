import { expect, it, vi } from 'vitest';
import { LiveRankIndexEngine } from './live-rank';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import {
  type PublishedRankProjection,
  RANK_MANIFEST_LANES,
  type RankProjectionNamespace,
  rankComponentLane,
} from './published-rank-projection';
import { PublishedRankPublisher } from './published-rank-publisher';

function replicaNamespace(
  fetch: (url: string, init?: RequestInit, lane?: string) => Promise<Response>
) {
  return {
    idFromName: (name: string): DurableObjectId => ({
      name,
      toString: () => name,
      equals: (other) => other.name === name,
    }),
    get: (id: DurableObjectId) => ({
      fetch: (url: string, init?: RequestInit) => fetch(url, init, id.name),
    }),
  } satisfies RankProjectionNamespace;
}

it('replays a durable interrupted generation before exposing any manifest', async ({
  onTestFinished,
}) => {
  const db = new NodeSqliteAdapter();
  onTestFinished(() => db.close());
  const engine = new LiveRankIndexEngine({
    storage: db,
    projectionEnabled: true,
  });
  const eventId = 'event';
  const first = {
    eventId,
    merchantId: 'merchant',
    attemptId: 'first',
    customerId: 'cust01',
    userId: 'user-internal',
    leaderboardUsername: 'First',
    score: 1,
    elapsedMs: 2,
    submittedAtMs: 3,
    attemptStatus: 'submitted' as const,
  };
  engine.recordSubmissionsBatch([first], 1000);
  const recorded = new Map<string, string>();
  let fail = true;
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    const row = JSON.parse(String(init?.body)) as {
      key: string;
      version: number;
      payload: string;
    };
    if (fail && row.key.startsWith('range:'))
      return new Response(null, { status: 503 });
    const address = JSON.stringify([row.key, row.version]);
    if (recorded.has(address)) expect(recorded.get(address)).toBe(row.payload);
    recorded.set(address, row.payload);
    return new Response(null, { status: 200 });
  });
  const replicas = replicaNamespace(fetch);
  let publisher = new PublishedRankPublisher(db, replicas);
  publisher.prepare(
    eventId,
    engine.getProjectionSource(eventId),
    'policy',
    1000
  );
  await expect(publisher.advance(eventId)).rejects.toThrow('Unable to stage');
  expect(recorded.size).toBe(1);

  engine.recordSubmissionsBatch(
    [{ ...first, attemptId: 'new', score: 2 }],
    2000
  );
  publisher = new PublishedRankPublisher(db, replicas);
  publisher.prepare(
    eventId,
    engine.getProjectionSource(eventId),
    'new-policy',
    2000
  );
  fail = false;
  await publisher.advance(eventId);
  expect(recorded.size).toBe(2);
  await publisher.advance(eventId);
  const committed = JSON.parse(
    recorded.get(JSON.stringify(['manifest', 1])) ?? '{}'
  ) as PublishedRankProjection;
  expect(committed).toMatchObject({ rankVersion: 1, moderationKey: 'policy' });
  expect(committed.top100[0]?.entry).not.toHaveProperty('userId');
  expect(committed.componentLanes).toEqual(
    [
      ...new Set([
        rankComponentLane('locator:01'),
        rankComponentLane(`range:${committed.ranges[0]?.rangeId}`),
      ]),
    ].sort((a, b) => a - b)
  );
  expect(
    fetch.mock.calls.filter(([, init]) =>
      String(init?.body).includes('"key":"manifest"')
    )
  ).toHaveLength(RANK_MANIFEST_LANES);
  expect(publisher.hasPending(eventId)).toBe(false);
});

it('rebuilds lazily when a stalled renewal could have crossed the replica idle deadline', async ({
  onTestFinished,
}) => {
  const db = new NodeSqliteAdapter();
  onTestFinished(() => db.close());
  const engine = new LiveRankIndexEngine({
    storage: db,
    projectionEnabled: true,
  });
  const fetch = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(null, { status: 200 })
  );
  const replicas = replicaNamespace(fetch);
  const publisher = new PublishedRankPublisher(db, replicas);
  const eventId = 'event';
  publisher.prepare(
    eventId,
    engine.getProjectionSource(eventId),
    'policy',
    1_000
  );
  await publisher.advance(eventId, 1_000);
  fetch.mockClear();

  const renewalAt = 1_000 + 12 * 60 * 60 * 1000;
  publisher.prepare(
    eventId,
    engine.getProjectionSource(eventId),
    'policy',
    renewalAt
  );
  expect(publisher.hasPending(eventId)).toBe(true);
  const afterExpiry = renewalAt + 12 * 60 * 60 * 1000;
  await publisher.advance(eventId, afterExpiry);
  expect(fetch).not.toHaveBeenCalled();
  expect(publisher.hasPending(eventId)).toBe(false);

  publisher.prepare(
    eventId,
    engine.getProjectionSource(eventId),
    'policy',
    afterExpiry
  );
  await publisher.advance(eventId, afterExpiry);
  expect(fetch).toHaveBeenCalledTimes(RANK_MANIFEST_LANES);
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({
    key: 'manifest',
    version: 2,
  });
});

it.each([
  200, 409,
])('uses a conservative renewal bound or rebuilds after an expired lane (%s)', async (status) => {
  const storage = new NodeSqliteAdapter();
  try {
    const eventId = 'event';
    const engine = new LiveRankIndexEngine({
      storage,
      projectionEnabled: true,
    });
    const fetch = vi.fn(
      async (url: string, _init?: RequestInit, lane?: string) =>
        new Response(null, {
          status:
            url.endsWith('/renew') &&
            lane === JSON.stringify(['rank-manifest', eventId, 7])
              ? status
              : 200,
        })
    );
    const replicas = replicaNamespace(fetch);
    const publisher = new PublishedRankPublisher(storage, replicas);
    const prepare = (at: number) =>
      publisher.prepare(
        eventId,
        engine.getProjectionSource(eventId),
        'policy',
        at
      );
    const start = 1_000;
    const halfDay = 12 * 60 * 60 * 1000;
    prepare(start);
    await publisher.advance(eventId, start);

    const firstRenew = start + halfDay;
    prepare(firstRenew);
    const finishRenew = firstRenew + 10 * 60 * 1000;
    await publisher.advance(eventId, finishRenew);
    expect(publisher.hasPending(eventId)).toBe(false);

    // The first lane can already have been purged even though the last was
    // renewed ten minutes later. A 409 forces a rebuild immediately.
    const rebuildAt = status === 409 ? finishRenew : firstRenew + 2 * halfDay;
    fetch.mockClear();
    prepare(rebuildAt);
    await publisher.advance(eventId, rebuildAt);
    expect(fetch).toHaveBeenCalledTimes(RANK_MANIFEST_LANES);
    expect(fetch.mock.calls.every(([url]) => url.endsWith('/stage'))).toBe(
      true
    );
  } finally {
    storage.close();
  }
});
