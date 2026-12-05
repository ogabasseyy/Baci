import { expect, it, vi } from 'vitest';
import {
  pushScheduledQuizSnapshot,
  type QuizSnapshotCache,
} from './quiz-edge-snapshot-refresh';

vi.mock('./quiz-edge-config', () => ({
  getQuizEdgeWorkerUrl: () => 'https://edge.example',
  getQuizInternalCoordinatorSecret: () => 'test-secret',
}));

const url = 'https://edge.example';

it('publishes changed content immediately and refreshes after elapsed time or wall-clock rollback', async () => {
  const cache: QuizSnapshotCache = new Map();
  using elapsed = vi.spyOn(performance, 'now').mockReturnValue(500);
  const fetchImpl = vi.fn<typeof fetch>(async (_, init) =>
    Response.json({
      applied: true,
      sourceUpdatedAtMs: JSON.parse(String(init?.body)).sourceUpdatedAtMs,
    })
  );
  const push = (sourceUpdatedAtMs: number, title: string) =>
    pushScheduledQuizSnapshot(
      url,
      { merchantId: 'one', sourceUpdatedAtMs, events: [{ title }] },
      cache,
      { fetchImpl }
    );

  await push(100_000, 'First');
  expect(await push(101_000, 'First')).toEqual({
    pushed: false,
    reason: 'unchanged',
  });
  await push(101_000, 'Second');
  await push(99_000, 'Second');
  elapsed.mockReturnValue(30_500);
  await push(100_000, 'Second');

  expect(fetchImpl).toHaveBeenCalledTimes(4);
});

it('never caches a newer revision accepted by another writer', async () => {
  const cache: QuizSnapshotCache = new Map();
  const fetchImpl = vi.fn<typeof fetch>(async () =>
    Response.json({ applied: false, sourceUpdatedAtMs: 100_500 })
  );
  for (const sourceUpdatedAtMs of [100_000, 101_000]) {
    await expect(
      pushScheduledQuizSnapshot(
        url,
        { merchantId: 'one', sourceUpdatedAtMs, events: [] },
        cache,
        { fetchImpl }
      )
    ).resolves.toEqual({ pushed: false, reason: 'revision_unconfirmed' });
  }
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect(cache.size).toBe(0);
});

it('reuses content accepted at the clamped Worker timestamp', async () => {
  const cache: QuizSnapshotCache = new Map();
  const fetchImpl = vi.fn<typeof fetch>(async () =>
    Response.json({ applied: true, sourceUpdatedAtMs: 70_000 })
  );
  const push = (sourceUpdatedAtMs: number) =>
    pushScheduledQuizSnapshot(
      url,
      { merchantId: 'one', sourceUpdatedAtMs, events: [] },
      cache,
      { fetchImpl }
    );

  await expect(push(100_000)).resolves.toMatchObject({ pushed: true });
  await expect(push(101_000)).resolves.toEqual({
    pushed: false,
    reason: 'unchanged',
  });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
