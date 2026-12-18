import { expect, it } from 'vitest';
import { LiveRankIndexEngine } from './live-rank';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import {
  readRankSourcePart,
  resolveRankProjectionPayload,
} from './rank-projection-outbox';

it('freezes only pending parts that the next rank update would replace', ({
  onTestFinished,
}) => {
  const db = new NodeSqliteAdapter();
  onTestFinished(() => db.close());
  const engine = new LiveRankIndexEngine({
    storage: db,
    projectionEnabled: true,
  });
  const eventId = 'event';
  const submission = {
    eventId,
    merchantId: 'merchant',
    attemptId: 'first',
    customerId: 'customer01',
    userId: 'user',
    leaderboardUsername: 'Player',
    score: 1,
    elapsedMs: 2,
    submittedAtMs: 3,
    attemptStatus: 'submitted' as const,
  };
  engine.recordSubmissionsBatch([submission], 1000);
  db.exec(
    "INSERT INTO live_rank_projection_outbox VALUES(?,'locator:01',1,NULL,NULL)",
    eventId
  );
  expect(
    db.exec<{ payload: string | null }>(
      'SELECT payload FROM live_rank_projection_outbox'
    ).rows[0]?.payload
  ).toBeNull();

  engine.recordSubmissionsBatch(
    [{ ...submission, attemptId: 'second', score: 2 }],
    2000
  );
  const read = readRankSourcePart(db);
  expect(JSON.parse(read(eventId, 'locator:01', 2))).toMatchObject({
    customer01: { score: 2, attemptId: 'second' },
  });
  expect(
    JSON.parse(resolveRankProjectionPayload(db, read, eventId, 'locator:01', 1))
  ).toMatchObject({ customer01: { score: 1, attemptId: 'first' } });
});
