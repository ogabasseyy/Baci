import { expect, it, onTestFinished } from 'vitest';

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

it('keeps locator revisions and pinned payloads consistent during a projection pause', async ({
  onTestFinished,
}) => {
  const { LiveRankIndexEngine } = await import('./live-rank');
  const { NodeSqliteAdapter } = await import('./node-sqlite-adapter');
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  const eventId = 'paused';
  const entry = {
    eventId,
    merchantId: 'merchant',
    customerId: 'customer-01',
    userId: 'user',
    attemptId: 'first',
    leaderboardUsername: 'Player',
    score: 1,
    elapsedMs: 50,
    submittedAtMs: 1000,
    attemptStatus: 'submitted' as const,
  };
  const enabled = new LiveRankIndexEngine({ storage, projectionEnabled: true });
  enabled.recordSubmissionsBatch([entry], 1000);
  const before = enabled.getProjectionSource(eventId).locatorVersions['01'];
  expect(before).toBe(1);
  storage.exec(
    'INSERT INTO live_rank_projection_outbox(event_id,part_key,version) VALUES(?,?,?)',
    eventId,
    'locator:01',
    before ?? -1
  );

  const disabled = new LiveRankIndexEngine({ storage });
  disabled.recordSubmissionsBatch(
    [{ ...entry, attemptId: 'better', score: 2 }],
    2000
  );

  const resumed = new LiveRankIndexEngine({ storage, projectionEnabled: true });
  expect(resumed.getProjectionSource(eventId).locatorVersions['01']).toBe(2);
  expect(
    storage.exec<{ payload: string }>(
      'SELECT payload FROM live_rank_projection_outbox WHERE event_id=?',
      eventId
    ).rows[0]?.payload
  ).toContain('"attemptId":"first"');
});

it('persists a trusted empty event tenant and rejects a different tenant', async ({
  onTestFinished,
}) => {
  const { LiveRankIndexEngine } = await import('./live-rank');
  const { NodeSqliteAdapter } = await import('./node-sqlite-adapter');
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  const engine = new LiveRankIndexEngine({ storage });
  const eventId = 'event';
  const merchantId = 'merchant';
  await expect(engine.getSharedStandings(eventId)).resolves.toMatchObject({
    merchantId: 'unknown',
  });

  engine.initializeEventTenant(eventId, merchantId);
  const restarted = new LiveRankIndexEngine({ storage });
  await expect(restarted.getSharedStandings(eventId)).resolves.toMatchObject({
    merchantId,
    participantCount: 0,
    top100: [],
  });
  expect(
    restarted.recordSubmission({
      eventId,
      merchantId: 'foreign',
      attemptId: 'foreign-attempt',
      customerId: 'foreign-customer',
      userId: 'foreign-user',
      leaderboardUsername: 'Foreign',
      score: 99,
      elapsedMs: 50,
      submittedAtMs: 1_000,
      attemptStatus: 'submitted',
    })
  ).toMatchObject({ accepted: false });
  const version = restarted.getPublishedManifest(eventId)?.version;
  restarted.initializeEventTenant(eventId, merchantId);
  expect(restarted.getPublishedManifest(eventId)?.version).toBe(version);
  expect(() => restarted.initializeEventTenant(eventId, 'foreign')).toThrow(
    'not_authorized'
  );
});

it.each([
  false,
  true,
])('publishes the tenant without exposing a buffered result (restarted: %s)', async (restart) => {
  const { LiveRankIndexEngine } = await import('./live-rank');
  const { NodeSqliteAdapter } = await import('./node-sqlite-adapter');
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  let engine = new LiveRankIndexEngine({ storage });
  const eventId = 'buffered-event';
  const merchantId = 'merchant';
  const submission = {
    eventId,
    merchantId,
    attemptId: 'buffered-attempt',
    customerId: 'buffered-customer',
    userId: 'buffered-user',
    leaderboardUsername: 'Buffered Player',
    score: 99,
    elapsedMs: 50,
    submittedAtMs: 1_000,
    attemptStatus: 'submitted' as const,
  };
  expect(engine.recordSubmission(submission)).toMatchObject({ accepted: true });
  if (restart) engine = new LiveRankIndexEngine({ storage });

  engine.initializeEventTenant(eventId, merchantId);
  const empty = await engine.getSharedStandings(eventId);
  expect(empty).toMatchObject({ merchantId, top100: [], participantCount: 0 });
  expect(engine.getPlayerPosition(eventId, submission.customerId)).toBeNull();

  engine.publishSnapshot(eventId);
  expect(await engine.getSharedStandings(eventId)).toMatchObject({
    merchantId,
    participantCount: 1,
  });
  expect(
    engine.getPlayerPosition(eventId, submission.customerId)
  ).toMatchObject({ rank: 1 });
});
