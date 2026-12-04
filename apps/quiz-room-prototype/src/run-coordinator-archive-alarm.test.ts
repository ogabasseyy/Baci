import { expect, it, vi } from 'vitest';
import { runCoordinatorArchiveAlarm } from './run-coordinator-archive-alarm';

it('only advances the pending archive after all rooms seal and passes through cancellation', async () => {
  const eventId = 'event';
  let pending = true;
  const snapshot = { eventId, allRoomsSealed: false };
  const advance = vi.fn(() => {
    pending = false;
    return Promise.resolve();
  });
  const coordinator = {
    getSnapshot: vi.fn(async () => snapshot),
    getControlState: vi.fn(() => ({
      cancelledEvents: { [eventId]: true },
      publishedEvents: {},
    })),
  } as never;
  const storage = { get: vi.fn(), put: vi.fn(), delete: vi.fn() };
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
    storage: storage as never,
    getServices: vi.fn(() => services),
    schedule: vi.fn(),
    confirmSource: vi.fn(),
  };
  await runCoordinatorArchiveAlarm(deps);
  expect(deps.getServices).not.toHaveBeenCalled();
  expect(advance).not.toHaveBeenCalled();

  snapshot.allRoomsSealed = true;
  await runCoordinatorArchiveAlarm(deps);
  expect(advance).toHaveBeenCalledExactlyOnceWith(
    { eventId, allRoomsSealed: true, cancelled: true },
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
    updatedAtMs: 1,
    sourceConfirmedAtMs: 1,
    sourceControlRequired,
    cancelledEvents: {},
    publishedEvents: {},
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
  ]);
  const deps = {
    archive: { pendingEvent: () => eventId, advance: vi.fn() },
    coordinator: {
      getSnapshot: async () => ({
        eventId,
        allRoomsSealed: true,
        endsAtMs: 100_000,
      }),
      getControlState: () => control,
      refreshControlStateFreshness,
    } as never,
    storage: {
      get: vi.fn((key: string) => Promise.resolve(saved.get(key))),
      put: vi.fn((key: string, value: unknown) => {
        saved.set(key, value);
        return Promise.resolve();
      }),
      delete: vi.fn(),
    } as never,
    confirmSource,
    getServices: vi.fn(),
    schedule,
    clock: () => now,
  };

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
    publishedEvents: { [eventId]: { publicationVersion: 'version' } },
  };
  schedule.mockClear();
  refreshControlStateFreshness.mockClear();
  confirmSource.mockClear();
  await runCoordinatorArchiveAlarm(deps);
  expect(schedule).not.toHaveBeenCalled();
  expect(refreshControlStateFreshness).not.toHaveBeenCalled();
  expect(confirmSource).not.toHaveBeenCalled();
});
