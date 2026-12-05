import { expect, it, onTestFinished, vi } from 'vitest';
import { createEmptyControlState } from './control-state';
import {
  type CoordinatorStateSnapshot,
  EventCoordinatorEngine,
} from './coordinator';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { runCoordinatorArchiveAlarm } from './run-coordinator-archive-alarm';

type AlarmDeps = Parameters<typeof runCoordinatorArchiveAlarm>[0];

function alarmStorage(saved = new Map<string, unknown>()) {
  function get<T>(key: string): Promise<T | undefined>;
  function get<T>(keys: string[]): Promise<Map<string, T>>;
  function get<T>(key: string | string[]) {
    if (Array.isArray(key)) throw new Error('Unexpected batch read');
    return Promise.resolve(saved.get(key) as T | undefined);
  }
  function erase(key: string): Promise<boolean>;
  function erase(keys: string[]): Promise<number>;
  function erase(key: string | string[]): Promise<boolean | number> {
    if (Array.isArray(key)) throw new Error('Unexpected batch delete');
    return Promise.resolve(saved.delete(key));
  }
  return {
    get,
    put(key: string | Record<string, unknown>, value?: unknown) {
      if (typeof key !== 'string') throw new Error('Unexpected batch write');
      saved.set(key, value);
      return Promise.resolve();
    },
    delete: erase,
  } satisfies AlarmDeps['storage'];
}

function makeSnapshot(eventId: string): CoordinatorStateSnapshot {
  return {
    eventId,
    allRoomsSealed: false,
    endsAtMs: 100_000,
    persistedCloseAtMs: 100_000,
    sealMode: 'scheduled_ends_at',
    expectedRoomIds: ['room'],
    sealedCount: 0,
    totalAttempts: 0,
    totalAnswers: 0,
    totalBatches: 0,
    manifestChecksumSha256: null,
    pendingRoomIds: ['room'],
    failedRooms: {},
  };
}

it('only advances the pending archive after all rooms seal and passes through cancellation', async () => {
  const eventId = 'event';
  let pending = true;
  const snapshot = makeSnapshot(eventId);
  const control = {
    ...createEmptyControlState(1),
    cancelledEvents: { [eventId]: { cancelledAtMs: 1 } },
  };
  const advance = vi.fn(() => {
    pending = false;
    return Promise.resolve();
  });
  const coordinator = {
    getSnapshot: vi.fn(async () => snapshot),
    getArchiveAlarmEvent: () => snapshot,
    getControlState: vi.fn(() => control),
    refreshControlStateFreshness: vi.fn(),
  } satisfies AlarmDeps['coordinator'];
  const services = {
    shards: 1,
    secret: 'key',
    read: vi.fn(),
    materialize: vi.fn(),
    metadata: vi.fn(),
    markMaterialized: vi.fn(),
    rpc: vi.fn(),
  };
  const deps = {
    archive: { pendingEvent: () => (pending ? eventId : null), advance },
    coordinator,
    storage: alarmStorage(),
    getServices: vi.fn(() => services),
    schedule: vi.fn(),
    confirmSource: vi.fn(),
  } satisfies AlarmDeps;
  await runCoordinatorArchiveAlarm(deps);
  expect(deps.getServices).not.toHaveBeenCalled();
  expect(advance).not.toHaveBeenCalled();

  snapshot.allRoomsSealed = true;
  await runCoordinatorArchiveAlarm(deps);
  expect(advance).toHaveBeenCalledExactlyOnceWith(
    { ...snapshot, cancelled: true },
    services
  );
  expect(deps.schedule).not.toHaveBeenCalled();
});

it.each([
  false,
  true,
])('maintains sealed pending control through settlement hold (source enrolled: %s)', async (sourceControlRequired) => {
  const eventId = 'event';
  let now = 120_000;
  let control = {
    ...createEmptyControlState(1),
    sourceConfirmedAtMs: 1,
  };
  const schedule = vi.fn();
  const refreshControlStateFreshness = vi.fn((_eventId: string, at: number) => {
    control = { ...control, updatedAtMs: at };
    return control;
  });
  const confirmSource = vi
    .fn(async (_eventId: string) => {
      control = { ...control, sourceConfirmedAtMs: now };
    })
    .mockRejectedValueOnce(new Error('outage'));
  const saved = new Map<string, unknown>([
    ['archive-retry', { retryAtMs: null }],
    ['source-control-event', sourceControlRequired ? eventId : 'other-event'],
  ]);
  const storage = alarmStorage(saved);
  const deps = {
    sourceEvent: await storage.get<string>('source-control-event'),
    archive: { pendingEvent: () => eventId, advance: vi.fn() },
    coordinator: {
      getArchiveAlarmEvent: () => ({
        eventId,
        allRoomsSealed: true,
        endsAtMs: 100_000,
        sealMode: 'scheduled_ends_at',
      }),
      getSnapshot: vi.fn(),
      getControlState: () => control,
      refreshControlStateFreshness,
    },
    storage,
    confirmSource,
    getServices: vi.fn(),
    schedule,
    clock: () => now,
  } satisfies AlarmDeps;

  await runCoordinatorArchiveAlarm(deps);

  expect(refreshControlStateFreshness).toHaveBeenCalledWith(eventId, now);
  if (sourceControlRequired)
    expect(confirmSource).toHaveBeenCalledExactlyOnceWith(eventId);
  else expect(confirmSource).not.toHaveBeenCalled();
  expect(control.sourceConfirmedAtMs).toBe(1);
  expect(schedule).toHaveBeenCalledExactlyOnceWith(now + 30_000);
  expect(deps.archive.advance).not.toHaveBeenCalled();

  schedule.mockClear();
  now += 1_000;
  await runCoordinatorArchiveAlarm(deps);
  expect(confirmSource).toHaveBeenCalledTimes(sourceControlRequired ? 1 : 0);
  expect(control.sourceConfirmedAtMs).toBe(1);
  expect(schedule).toHaveBeenCalledExactlyOnceWith(now + 29_000);

  schedule.mockClear();
  now += 29_000;
  await runCoordinatorArchiveAlarm(deps);
  expect(confirmSource).toHaveBeenCalledTimes(sourceControlRequired ? 2 : 0);
  expect(control.sourceConfirmedAtMs).toBe(sourceControlRequired ? now : 1);
  expect(schedule).toHaveBeenCalledExactlyOnceWith(now + 30_000);

  now = 100_000 + 120_000 + 24 * 60 * 60 * 1000;
  schedule.mockClear();
  refreshControlStateFreshness.mockClear();
  confirmSource.mockClear();
  await runCoordinatorArchiveAlarm(deps);
  expect(schedule).not.toHaveBeenCalled();
  expect(refreshControlStateFreshness).not.toHaveBeenCalled();
  expect(confirmSource).not.toHaveBeenCalled();

  saved.set('archive-retry', { retryAtMs: now + 60_000 });
  await runCoordinatorArchiveAlarm(deps);
  expect(schedule).toHaveBeenCalledExactlyOnceWith(now + 60_000);
  expect(refreshControlStateFreshness).not.toHaveBeenCalled();
  expect(confirmSource).not.toHaveBeenCalled();

  now = 150_000;
  saved.set('archive-retry', { retryAtMs: null });
  control = {
    ...control,
    publishedEvents: {
      [eventId]: {
        publicationVersion: 'version',
        publishedAtMs: now,
        eventStatus: 'completed',
      },
    },
  };
  schedule.mockClear();
  refreshControlStateFreshness.mockClear();
  confirmSource.mockClear();
  await runCoordinatorArchiveAlarm(deps);
  expect(schedule).not.toHaveBeenCalled();
  expect(refreshControlStateFreshness).not.toHaveBeenCalled();
  expect(confirmSource).not.toHaveBeenCalled();
});

it.each([
  false,
  true,
])('refreshes a closing event before the first room archive (source enrolled: %s)', async (sourceControlRequired) => {
  const eventId = 'closing';
  const now = 120_000;
  const event = { ...makeSnapshot(eventId), endsAtMs: 60_000 };
  const refreshControlStateFreshness = vi.fn();
  const confirmSource = vi.fn();
  const schedule = vi.fn();
  const getSnapshot = vi.fn();
  const deps = {
    sourceEvent: sourceControlRequired ? eventId : undefined,
    archive: { pendingEvent: () => null, advance: vi.fn() },
    coordinator: {
      getArchiveAlarmEvent: () => event,
      getSnapshot,
      getControlState: () => ({
        ...createEmptyControlState(1),
        sourceConfirmedAtMs: 1,
      }),
      refreshControlStateFreshness,
    },
    storage: alarmStorage(),
    confirmSource,
    getServices: vi.fn(),
    schedule,
    clock: () => now,
  } satisfies AlarmDeps;

  await runCoordinatorArchiveAlarm(deps);
  expect(refreshControlStateFreshness).toHaveBeenCalledWith(eventId, now);
  expect(confirmSource).toHaveBeenCalledTimes(sourceControlRequired ? 1 : 0);
  expect(getSnapshot).not.toHaveBeenCalled();
  expect(deps.archive.advance).not.toHaveBeenCalled();
  expect(schedule).toHaveBeenCalledExactlyOnceWith(now + 30_000);
});

it.each([
  false,
  true,
])('refreshes real pre-archive closing state without shortening durable room retry (missing seal mode: %s)', async (missingSealMode) => {
  const database = new NodeSqliteAdapter();
  onTestFinished(() => database.close());
  const start = 1_760_000_000_000;
  const eventId = 'legacy';
  const sealRoom = vi.fn().mockRejectedValue(new Error('archive unavailable'));
  const roomClient = { sealRoom };
  const engine = new EventCoordinatorEngine({ storage: database, roomClient });
  engine.freezeExpectedRooms({
    eventId,
    endsAtMs: start,
    expectedRoomIds: ['legacy:room'],
    nowMs: start - 100,
  });
  expect(engine.getArchiveAlarmEvent(null)).toBeNull();
  await engine.tickLifecycle(start);
  await engine.tickLifecycle(start + 15_000);
  await engine.tickLifecycle(start + 45_000);
  expect(sealRoom).toHaveBeenCalledTimes(3);
  if (missingSealMode)
    database.exec('UPDATE coordinator_events SET seal_mode = NULL');

  // An earlier control heartbeat wakes the restarted coordinator while
  // the only room still has no archive receipt and is backed off.
  const restarted = new EventCoordinatorEngine({
    storage: database,
    roomClient,
  });
  const now = start + 61_000;
  expect(await restarted.tickLifecycle(now)).toEqual({
    nextAlarmAtMs: start + 105_000,
  });
  const getSnapshot = vi.spyOn(restarted, 'getSnapshot');
  const confirmSource = vi.fn();
  const schedule = vi.fn();
  await runCoordinatorArchiveAlarm({
    archive: { pendingEvent: () => null, advance: vi.fn() },
    coordinator: restarted,
    storage: alarmStorage(),
    confirmSource,
    getServices: vi.fn(),
    schedule,
    clock: () => now,
  });

  expect(restarted.getControlState(eventId)?.updatedAtMs).toBe(now);
  expect(schedule).toHaveBeenCalledExactlyOnceWith(now + 30_000);
  expect(confirmSource).not.toHaveBeenCalled();
  expect(getSnapshot).not.toHaveBeenCalled();
  expect(sealRoom).toHaveBeenCalledTimes(3);
});
