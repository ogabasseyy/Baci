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
