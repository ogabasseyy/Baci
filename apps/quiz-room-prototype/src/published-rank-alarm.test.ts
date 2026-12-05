import { expect, it, vi } from 'vitest';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { LiveRankIndexEngine } from './live-rank';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { PublishedRankAlarm } from './published-rank-alarm';
import {
  RANK_MANIFEST_LANES,
  type RankProjectionNamespace,
} from './published-rank-projection';
import { PublishedRankPublisher } from './published-rank-publisher';

it('coalesces ranking work and stops polling after a terminal source confirmation', async ({
  onTestFinished,
}) => {
  let now = 10_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  onTestFinished(() => clock.mockRestore());
  const db = new NodeSqliteAdapter();
  onTestFinished(() => db.close());
  const control = new QuizControlStateStore(createEmptyControlState(now, 1));
  const engine = new LiveRankIndexEngine({
    storage: db,
    controlState: control,
    projectionEnabled: true,
  });
  const fetch = vi.fn(async () => new Response(null, { status: 200 }));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  onTestFinished(() => warn.mockRestore());
  const replicas = {
    idFromName: (id: string) => id,
    get: () => ({ fetch }),
  } as unknown as RankProjectionNamespace;
  const publisher = new PublishedRankPublisher(db, replicas);
  let atMs: number | null = null;
  const storage = {
    get: async () => undefined,
    put: vi.fn(async () => undefined),
    getAlarm: async () => atMs,
    setAlarm: async (at: number | Date) => {
      atMs = Number(at);
    },
  } satisfies ConstructorParameters<typeof PublishedRankAlarm>[0];
  const refresh = vi.fn(async () => undefined);
  const alarm = new PublishedRankAlarm(
    storage,
    publisher,
    engine,
    control,
    refresh
  );
  await expect(
    alarm.schedule('event', { startsAtMs: 50_000, endsAtMs: 20_000 })
  ).rejects.toThrow();
  expect(storage.put).not.toHaveBeenCalled();
  expect(atMs).toBeNull();
  await alarm.schedule('event', { startsAtMs: 20_000, endsAtMs: 50_000 });
  now++;
  await alarm.schedule('event');
  expect(storage.put).toHaveBeenCalledTimes(1);
  expect(atMs).toBe(15_000);
  now = 15_000;
  atMs = null;
  fetch.mockResolvedValueOnce(
    new Response('internal payload', { status: 409 })
  );
  await alarm.run();
  expect(warn).toHaveBeenCalledWith('[quiz] Published ranks awaiting retry', {
    eventId: 'event',
    stage: 'drain',
    replicaOperation: 'stage-manifest',
    replicaStatus: 409,
  });
  expect(warn.mock.calls.flat()).not.toContain('internal payload');
  expect(atMs).toBe(20_000);
  fetch.mockClear();
  atMs = null;
  await alarm.run();
  expect(fetch).toHaveBeenCalledTimes(RANK_MANIFEST_LANES);
  now = 20_000;
  atMs = null;
  control.applySnapshot({
    ...createEmptyControlState(now, 2),
    publishedEvents: {
      event: { publishedAtMs: now, eventStatus: 'completed' },
    },
  });
  await alarm.run();
  expect(fetch).toHaveBeenCalledTimes(RANK_MANIFEST_LANES);
  expect(atMs).toBe(25_000);

  now = 170_000;
  atMs = null;
  control.applySnapshot({
    ...createEmptyControlState(now, 3),
    blockedAttemptIds: ['moderated'],
    publishedEvents: {
      event: { publishedAtMs: 20_000, eventStatus: 'completed' },
    },
  });
  await alarm.run();
  expect(fetch).toHaveBeenCalledTimes(2 * RANK_MANIFEST_LANES);
  expect(atMs).toBe(230_000);
  now++;
  await alarm.schedule('event');
  expect(atMs).toBe(230_000);

  now = 230_000;
  atMs = null;
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  control.applySnapshot({
    ...createEmptyControlState(now, 4),
    blockedAttemptIds: ['changed-again'],
  });
  await alarm.run();
  expect(publisher.hasPending('event')).toBe(true);
  expect(atMs).toBe(290_000);

  now = 290_000;
  atMs = null;
  fetch.mockClear();
  control.applySnapshot({
    ...createEmptyControlState(now, 5),
    blockedAttemptIds: ['moderated'],
    publishedEvents: {
      event: {
        publishedAtMs: 20_000,
        eventStatus: 'completed',
        publicationVersion: 'a'.repeat(64),
      },
    },
  });
  await alarm.run();
  expect(fetch).not.toHaveBeenCalled();
  expect(atMs).toBeNull();

  // Even an event without a final marker has a finite polling deadline.
  now = 170_000 + 24 * 60 * 60 * 1000;
  control.applySnapshot({
    ...createEmptyControlState(now, 6),
    publishedEvents: {
      event: { publishedAtMs: 20_000, eventStatus: 'completed' },
    },
  });
  refresh.mockClear();
  await alarm.run();
  expect(refresh).not.toHaveBeenCalled();
  expect(atMs).toBeNull();
});
