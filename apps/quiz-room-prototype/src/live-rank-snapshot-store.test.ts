import { expect, it } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { LiveRankIndexEngine } from './live-rank';
import { LiveRankSnapshotStore } from './live-rank-snapshot-store';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

it('shares persisted ranges, manifest and locators across snapshot readers', async ({
  onTestFinished,
}) => {
  const now = Date.now();
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  const control = new QuizControlStateStore(createEmptyControlState(now));
  const engine = new LiveRankIndexEngine({
    storage,
    controlState: control,
    projectionEnabled: true,
  });
  const entry = {
    eventId: 'event',
    merchantId: 'merchant',
    attemptId: 'attempt',
    customerId: 'customer-123',
    userId: 'user',
    leaderboardUsername: 'Player',
    score: 7,
    elapsedMs: 500,
    submittedAtMs: now,
    attemptStatus: 'submitted' as const,
  };
  engine.recordSubmissionsBatch([entry], now);

  // Construct a fresh reader over the persisted source after an isolate restart.
  const store = new LiveRankSnapshotStore(storage, control, true);
  store.initialize();
  expect(
    store.getPlayerPosition('event', 'customer-123', 'merchant')
  ).toMatchObject({
    rank: 1,
    version: 1,
    entry: { attemptId: 'attempt' },
  });
  expect(() =>
    store.getPlayerPosition('event', 'customer-123', 'other')
  ).toThrow();
  const projection = store.getProjectionSource('event');
  expect(projection.manifest).toMatchObject({ version: 1, totalCount: 1 });
  expect(projection.locatorVersions).toEqual({ '23': 1 });
  expect(projection.top100()).toMatchObject([
    { rank: 1, entry: { attemptId: 'attempt' } },
  ]);
  await expect(
    store.getPositionBucket('event', '123', 1)
  ).resolves.toMatchObject({
    version: 1,
    players: [],
  });
  await expect(store.getSharedStandings('event')).resolves.toMatchObject({
    merchantId: 'merchant',
    top100: [{ entry: { displayName: 'Player', rank: 1 } }],
  });
});
