import { expect, it, vi } from 'vitest';
import { createEmptyControlState } from './control-state';
import { EventCoordinatorEngine } from './coordinator';
import { CoordinatorLifecycleDriver } from './coordinator-lifecycle';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

function fixture() {
  const storage = new NodeSqliteAdapter();
  const engine = new EventCoordinatorEngine({
    storage,
    roomClient: { sealRoom: vi.fn() },
  });
  const freeze = (eventId: string, endsAtMs: number) =>
    engine.freezeExpectedRooms({
      eventId,
      endsAtMs,
      nowMs: 1,
      expectedRoomIds: [`${eventId}:room`],
    });
  const sweep =
    vi.fn<
      ConstructorParameters<typeof CoordinatorLifecycleDriver>[0]['sweepClose']
    >();
  const control = createEmptyControlState(1);
  const driver = () =>
    new CoordinatorLifecycleDriver({
      storage,
      // freezeExpectedRooms initializes the real coordinator SQLite schema.
      ensureSchemaSync: vi.fn(),
      getControlState: () => control,
      refreshControlStateFreshness: vi.fn(),
      sweepClose: sweep,
    });
  return { storage, freeze, sweep, control, driver };
}

it('uses a closed event before its first archive and scopes an explicit archive to that event', ({
  onTestFinished,
}) => {
  const { storage, freeze, driver } = fixture();
  onTestFinished(() => storage.close());
  const lifecycle = driver();
  freeze('active', 30_000);
  expect(lifecycle.getArchiveAlarmEvent(null)).toBeNull();
  expect(lifecycle.getArchiveAlarmEvent('active')).toBeNull();

  freeze('closing', 40_000);
  freeze('cancelled', 35_000);
  storage.exec(
    `UPDATE coordinator_events
     SET persisted_close_at_ms = 40_000,
         seal_mode = CASE WHEN event_id = 'cancelled' THEN 'cancelled' END
     WHERE event_id IN ('closing', 'cancelled')`
  );
  expect(lifecycle.getArchiveAlarmEvent(null)).toEqual({
    eventId: 'closing',
    endsAtMs: 40_000,
    allRoomsSealed: false,
    sealMode: null,
  });
  expect(lifecycle.getArchiveAlarmEvent('cancelled')).toMatchObject({
    eventId: 'cancelled',
    sealMode: 'cancelled',
  });
  storage.exec(
    "UPDATE coordinator_events SET manifest_checksum_sha256 = 'sealed' WHERE event_id = 'closing'"
  );
  expect(lifecycle.getArchiveAlarmEvent(null)).toBeNull();
  expect(lifecycle.getArchiveAlarmEvent('closing')).toMatchObject({
    eventId: 'closing',
    allRoomsSealed: true,
  });
});

it('preserves cancellation room retry deadlines and increments backoff after a restart', async ({
  onTestFinished,
}) => {
  const { storage, freeze, sweep, control, driver } = fixture();
  onTestFinished(() => storage.close());
  const eventId = 'cancelled';
  freeze(eventId, 120_000);
  control.cancelledEvents = { [eventId]: { cancelledAtMs: 1 } };
  const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  onTestFinished(() => warn.mockRestore());
  sweep.mockRejectedValue(new Error('room unavailable'));

  expect(await driver().tickLifecycle(1_000)).toEqual({
    nextAlarmAtMs: 16_000,
  });
  const restarted = driver();
  expect(await restarted.tickLifecycle(9_000)).toEqual({
    nextAlarmAtMs: 16_000,
  });
  expect(sweep).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ eventId, mode: 'cancelled' })
  );
  expect(await restarted.tickLifecycle(16_000)).toEqual({
    nextAlarmAtMs: 46_000,
  });
  expect(sweep).toHaveBeenCalledTimes(2);
});
