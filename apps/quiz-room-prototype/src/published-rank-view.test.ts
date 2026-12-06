import { expect, it } from 'vitest';
import { LiveRankIndexEngine } from './live-rank';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

it('returns a refreshed top 100 and matching bucket from the same published version', async ({
  onTestFinished,
}) => {
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  const engine = new LiveRankIndexEngine({ storage });
  const eventId = 'new-version';
  await expect(engine.getSharedStandings(eventId)).resolves.toMatchObject({
    version: 0,
    top100: [],
  });
  engine.recordSubmissionsBatch(
    Array.from({ length: 101 }, (_, index) => ({
      eventId,
      merchantId: 'merchant',
      attemptId: `a${index}`,
      customerId: `c${index}`,
      userId: `u${index}`,
      leaderboardUsername: `Player ${index}`,
      score: 101 - index,
      elapsedMs: 50,
      submittedAtMs: index,
      attemptStatus: 'submitted' as const,
    })),
    1000
  );
  const current = await engine.getSharedStandings(eventId);
  expect(current.top100).toHaveLength(100);
  expect(current.participantCount).toBe(101);

  const bucket = await engine.getPositionBucket(eventId, '100', 0);
  expect(bucket.version).toBe(current.version);
  expect(bucket.refreshedStandings).toEqual(current);
  expect(bucket.players).toMatchObject([{ entry: { rank: 101 } }]);
  const matching = await engine.getPositionBucket(
    eventId,
    '100',
    current.version
  );
  expect(matching.refreshedStandings).toBeUndefined();
  expect(matching.players).toEqual(bucket.players);
});
