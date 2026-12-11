import { expect, it } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { ResultShardEngine } from './result-shard';
import {
  sampleEventMeta,
  sampleRecord,
} from './result-shard-attempt-reader.test-support';

it('can check breakdown publication without fetching the winner award', async () => {
  const meta = sampleEventMeta();
  const record = sampleRecord(1);
  const controlState = new QuizControlStateStore(
    createEmptyControlState(meta.publishedAtMs, 1)
  );
  const storage = new NodeSqliteAdapter(':memory:');
  const shard = new ResultShardEngine({ shardIndex: 0, storage, controlState });
  shard.materializeResultsBatch(meta, [record]);
  const reader = {
    attemptId: record.attemptId,
    callerUserId: record.userId,
    expectedEventId: meta.eventId,
    nowMs: meta.publishedAtMs + 1_000,
  };
  await expect(shard.getAttemptResult(reader, false)).resolves.toMatchObject({
    availability: 'pending',
  });
  controlState.applySnapshot({
    ...createEmptyControlState(meta.publishedAtMs, 2),
    publishedEvents: {
      [meta.eventId]: {
        publishedAtMs: meta.publishedAtMs,
        eventStatus: 'completed',
      },
    },
  });
  await expect(
    shard.getAttemptResult({ ...reader, callerUserId: 'other' }, false)
  ).resolves.toMatchObject({ availability: 'unavailable' });
  await expect(shard.getAttemptResult(reader, false)).resolves.toMatchObject({
    availability: 'final',
  });
  expect(shard.getOriginCallCount()).toBe(0);
  storage.close();
});
