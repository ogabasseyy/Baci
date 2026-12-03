import { expect, it, vi } from 'vitest';
import { LiveRankIndexEngine } from './live-rank';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import {
  type PublishedRankProjection,
  RANK_MANIFEST_LANES,
  type RankProjectionNamespace,
} from './published-rank-projection';
import { PublishedRankPublisher } from './published-rank-publisher';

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
  const replicas = {
    idFromName: (id: string) => id,
    get: () => ({ fetch }),
  } as unknown as RankProjectionNamespace;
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
  expect(
    fetch.mock.calls.filter(([, init]) =>
      String(init?.body).includes('"key":"manifest"')
    )
  ).toHaveLength(RANK_MANIFEST_LANES);
  expect(publisher.hasPending(eventId)).toBe(false);
});
