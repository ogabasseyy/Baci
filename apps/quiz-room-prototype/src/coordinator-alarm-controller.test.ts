import { afterEach, expect, it, vi } from 'vitest';
import {
  type CoordinatorStateSnapshot,
  EventCoordinatorEngine,
} from './coordinator';
import { CoordinatorAlarmController } from './coordinator-alarm-controller';
import { LIFECYCLE_BATCH_CONTINUE_DELAY_MS } from './coordinator-lifecycle';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

afterEach(() => vi.useRealTimers());

it.each([
  [true, false, LIFECYCLE_BATCH_CONTINUE_DELAY_MS],
  [false, false, 15_000],
  [false, true, null],
])('schedules a manual sweep retry (archive progressing: %s, sealed: %s)', async (archiveInProgress, allRoomsSealed, retryDelay) => {
  vi.useFakeTimers();
  const now = 1_000;
  vi.setSystemTime(now);
  const database = new NodeSqliteAdapter(':memory:');
  try {
    const engine = new EventCoordinatorEngine({
      storage: database,
      roomClient: { sealRoom: vi.fn() },
    });
    const setAlarm = vi.fn();
    const alarms = new CoordinatorAlarmController({ setAlarm }, engine);
    const snapshot: CoordinatorStateSnapshot = {
      eventId: 'event',
      endsAtMs: now,
      persistedCloseAtMs: now,
      sealMode: 'persisted_close',
      expectedRoomIds: ['room'],
      sealedCount: allRoomsSealed ? 1 : 0,
      allRoomsSealed,
      totalAttempts: 0,
      totalAnswers: 0,
      totalBatches: 0,
      manifestChecksumSha256: null,
      archiveInProgress,
      pendingRoomIds: allRoomsSealed ? [] : ['room'],
      failedRooms: {},
    };

    expect(await alarms.runManualSweep(async () => snapshot)).toBe(snapshot);
    if (retryDelay === null) expect(setAlarm).not.toHaveBeenCalled();
    else expect(setAlarm).toHaveBeenCalledExactlyOnceWith(now + retryDelay);
  } finally {
    database.close();
  }
});
