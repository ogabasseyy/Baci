import { expect, it } from 'vitest';

it.each([
  false,
  true,
])('keeps published ranges and player locators consistent after rollback (atomic batch: %s)', async (atomicBatch) => {
  const { LiveRankIndexEngine } = await import('./live-rank');
  const { NodeSqliteAdapter } = await import('./node-sqlite-adapter');
  const storage = new NodeSqliteAdapter();
  const engine = new LiveRankIndexEngine({ storage });
  const submission = {
    eventId: 'rollback',
    merchantId: 'merchant',
    attemptId: 'attempt',
    customerId: 'customer',
    userId: 'user',
    leaderboardUsername: 'Player',
    score: 1,
    elapsedMs: 50,
    submittedAtMs: 1000,
    attemptStatus: 'submitted' as const,
  };

  try {
    engine.getPublishedManifest(submission.eventId);
    if (!atomicBatch) engine.recordSubmission(submission);
    storage.exec(`
        CREATE TRIGGER reject_manifest BEFORE INSERT ON live_rank_manifest
        BEGIN SELECT RAISE(ABORT, 'manifest write failed'); END
      `);
    expect(() =>
      atomicBatch
        ? engine.recordSubmissionsBatch([submission], 1000)
        : engine.publishSnapshot(submission.eventId, 1000)
    ).toThrow('manifest write failed');
    expect(
      engine.getPlayerPosition(submission.eventId, submission.customerId)
    ).toBeNull();
    storage.exec('DROP TRIGGER reject_manifest');
    expect(engine.publishSnapshot(submission.eventId, 2000).totalEntries).toBe(
      atomicBatch ? 0 : 1
    );
    if (atomicBatch) {
      expect(
        engine.recordSubmissionsBatch([submission], 2000).acceptedCount
      ).toBe(1);
    }
    expect(
      engine.getPlayerPosition(submission.eventId, submission.customerId)
    ).toMatchObject({ rank: 1 });
  } finally {
    storage.close();
  }
});
