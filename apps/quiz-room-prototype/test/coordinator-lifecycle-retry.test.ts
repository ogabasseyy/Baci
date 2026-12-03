import { describe, expect, it, vi } from 'vitest';
import type { QuizRoomSealManifest } from '../src/contracts';
import { createEmptyControlState } from '../src/control-state';
import { EventCoordinatorEngine } from '../src/coordinator';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';

function buildManifest(
  eventId: string,
  roomId: string,
  persistedCloseAtMs: number,
  mode: QuizRoomSealManifest['sealMode'],
  eventStatus: QuizRoomSealManifest['eventStatus'] = 'completed'
): QuizRoomSealManifest {
  return {
    eventId,
    roomId,
    persistedCloseAtMs,
    sealMode: mode,
    eventStatus,
    attemptCount: 0,
    answerCount: 0,
    batchIds: [],
    batchCount: 0,
    roomChecksumSha256: 'c'.repeat(64),
  };
}

describe('Coordinator lifecycle retries, batching, and early cancellation', () => {
  it('continues a checkpointed room after the batch delay and backs off only when the checkpoint stalls', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const pending = {
      archiveInProgress: true as const,
      archivedAttemptCount: 256,
      attemptCount: 320,
    };
    const sealRoom = vi
      .fn<import('../src/coordinator').CoordinatorRoomClient['sealRoom']>()
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ ...pending, archivedAttemptCount: 288 })
      .mockImplementation(
        async ({ eventId, roomId, persistedCloseAtMs, mode }) =>
          buildManifest(eventId, roomId, persistedCloseAtMs, mode)
      );
    const room = 'evt:room';
    const now = 1750000000000;
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: { sealRoom },
    });
    coord.freezeExpectedRooms({
      eventId: 'evt',
      endsAtMs: now - 1,
      expectedRoomIds: [room],
      nowMs: now - 100,
    });
    expect(await coord.tickLifecycle(now)).toEqual({
      nextAlarmAtMs: now + 1000,
    });
    expect((await coord.getSnapshot('evt')).allRoomsSealed).toBe(false);
    expect(await coord.tickLifecycle(now + 1000)).toEqual({
      nextAlarmAtMs: now + 1000 + 15000,
    });
    expect((await coord.getSnapshot('evt')).failedRooms[room]).toMatch(
      /progress/i
    );
    expect(await coord.tickLifecycle(now + 16000)).toEqual({
      nextAlarmAtMs: now + 17000,
    });
    expect(await coord.tickLifecycle(now + 17000)).toEqual({
      nextAlarmAtMs: null,
    });
    storage.close();
  });

  it('retries a failed room while another room is still archiving', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const sealRoom = vi
      .fn<import('../src/coordinator').CoordinatorRoomClient['sealRoom']>()
      .mockRejectedValueOnce(new Error('Transient archive failure'))
      .mockResolvedValueOnce({
        archiveInProgress: true,
        archivedAttemptCount: 32,
        attemptCount: 1000,
      })
      .mockImplementation(
        async ({ eventId, roomId, persistedCloseAtMs, mode }) =>
          buildManifest(eventId, roomId, persistedCloseAtMs, mode)
      );
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: { sealRoom },
    });
    const now = 1750000000000;
    coord.freezeExpectedRooms({
      eventId: 'evt',
      endsAtMs: now - 1,
      expectedRoomIds: ['evt:retry', 'evt:slow'],
      nowMs: now - 100,
    });
    await coord.sweepClose({ eventId: 'evt', nowMs: now, maxRoomsPerSweep: 2 });
    await coord.sweepClose({
      eventId: 'evt',
      nowMs: now + 1000,
      maxRoomsPerSweep: 1,
    });
    expect(sealRoom.mock.calls[2]?.[0].roomId).toBe('evt:retry');
    storage.close();
  });

  it('keeps archive progress in the sweep when lower-attempt retries fill the batch', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const archive = 'evt:archive';
    const retryRooms = Array.from(
      { length: 33 },
      (_, index) => `evt:retry-${index}`
    );
    const now = 1750000000000;
    const sealRoom = vi.fn(
      async ({
        eventId,
        roomId,
        persistedCloseAtMs,
        mode,
      }: Parameters<
        import('../src/coordinator').CoordinatorRoomClient['sealRoom']
      >[0]) => buildManifest(eventId, roomId, persistedCloseAtMs, mode)
    );
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: { sealRoom },
    });
    coord.freezeExpectedRooms({
      eventId: 'evt',
      endsAtMs: now - 1,
      expectedRoomIds: [archive, ...retryRooms],
      nowMs: now - 100,
    });
    storage.exec("UPDATE coordinator_room_seals SET status='retry',attempts=1");
    storage.exec(
      "UPDATE coordinator_room_seals SET status='archiving',attempts=8 WHERE room_id=?",
      archive
    );
    await coord.sweepClose({
      eventId: 'evt',
      nowMs: now,
      maxRoomsPerSweep: 32,
    });
    const selected = sealRoom.mock.calls.map(([params]) => params.roomId);
    expect(selected).toHaveLength(32);
    expect(selected).toContain(archive);
    expect(selected.some((roomId) => retryRooms.includes(roomId))).toBe(true);
    storage.close();
  });

  it('retries partial early cancellations before endsAtMs with exponential backoff', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    let failSecondRoom = true;
    const sealCalls: Array<{ roomId: string; mode: string }> = [];
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(
          async ({ eventId, roomId, persistedCloseAtMs, mode }) => {
            sealCalls.push({ roomId, mode });
            if (roomId.endsWith('room-0001') && failSecondRoom) {
              throw new Error('transient room failure');
            }
            return buildManifest(
              eventId,
              roomId,
              persistedCloseAtMs,
              mode,
              'cancelled'
            );
          }
        ),
      },
    });

    const t0 = 1_760_000_000_000;
    coord.freezeExpectedRooms({
      eventId: 'evt-cancel-1',
      endsAtMs: t0 + 3_600_000,
      expectedRoomIds: ['evt-cancel-1:room-0000', 'evt-cancel-1:room-0001'],
      nowMs: t0,
    });

    const firstSweep = await coord.sweepClose({
      eventId: 'evt-cancel-1',
      nowMs: t0 + 10_000,
      mode: 'cancelled',
    });
    expect(firstSweep.allRoomsSealed).toBe(false);
    expect(firstSweep.failedRooms['evt-cancel-1:room-0001']).toContain(
      'transient room failure'
    );

    const retry1 = await coord.tickLifecycle(t0 + 25_000);
    expect(retry1.nextAlarmAtMs).toBe(t0 + 25_000 + 15_000);

    const retry2 = await coord.tickLifecycle(t0 + 40_000);
    expect(retry2.nextAlarmAtMs).toBe(t0 + 40_000 + 30_000);

    failSecondRoom = false;
    const retry3 = await coord.tickLifecycle(t0 + 70_000);
    expect(retry3.nextAlarmAtMs).toBeNull();
    expect((await coord.getSnapshot('evt-cancel-1')).allRoomsSealed).toBe(true);
    expect(sealCalls.every((c) => c.mode === 'cancelled')).toBe(true);
    storage.close();
  });

  it('bounds alarm sweeps per tick and coalesces alarms across multiple events', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const sealedRooms: string[] = [];
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(
          async ({ eventId, roomId, persistedCloseAtMs, mode }) => {
            sealedRooms.push(roomId);
            return buildManifest(eventId, roomId, persistedCloseAtMs, mode);
          }
        ),
      },
    });

    const t0 = 1_760_000_000_000;
    coord.freezeExpectedRooms({
      eventId: 'evt-batch-1',
      endsAtMs: t0 + 10_000,
      expectedRoomIds: [
        'evt-batch-1:room-0000',
        'evt-batch-1:room-0001',
        'evt-batch-1:room-0002',
      ],
      nowMs: t0,
    });
    coord.freezeExpectedRooms({
      eventId: 'evt-soon-2',
      endsAtMs: t0 + 20_000,
      expectedRoomIds: ['evt-soon-2:room-0000'],
      nowMs: t0,
    });

    const tick1 = await coord.tickLifecycle(t0 + 12_000, {
      maxRoomsPerSweep: 2,
    });
    expect(sealedRooms).toEqual([
      'evt-batch-1:room-0000',
      'evt-batch-1:room-0001',
    ]);
    expect(tick1.nextAlarmAtMs).toBe(t0 + 13_000);

    const tick2 = await coord.tickLifecycle(t0 + 13_000, {
      maxRoomsPerSweep: 2,
    });
    expect(sealedRooms).toEqual([
      'evt-batch-1:room-0000',
      'evt-batch-1:room-0001',
      'evt-batch-1:room-0002',
    ]);
    expect(tick2.nextAlarmAtMs).toBe(t0 + 22_000);
    storage.close();
  });

  it('logs and backs off on unexpected sweepClose throw and sweeps control-state-cancelled events early', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sealedModes: string[] = [];
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(
          async ({ eventId, roomId, persistedCloseAtMs, mode }) => {
            sealedModes.push(mode);
            return buildManifest(
              eventId,
              roomId,
              persistedCloseAtMs,
              mode,
              'cancelled'
            );
          }
        ),
      },
    });

    const t0 = 1_760_000_000_000;
    coord.freezeExpectedRooms({
      eventId: 'evt-cancelled-cs',
      endsAtMs: t0 + 120_000,
      expectedRoomIds: ['evt-cancelled-cs:room-0000'],
      nowMs: t0,
    });
    coord.setControlState('evt-cancelled-cs', {
      ...createEmptyControlState(t0, 2),
      cancelledEvents: { 'evt-cancelled-cs': { cancelledAtMs: t0 } },
    });

    vi.spyOn(coord, 'sweepClose').mockRejectedValueOnce(
      new Error('storage I/O failure')
    );
    const failedTick = await coord.tickLifecycle(t0 + 45_000);
    expect(coord.getControlState('evt-cancelled-cs')?.updatedAtMs).toBe(t0);
    expect(failedTick.nextAlarmAtMs).toBe(t0 + 45_000 + 15_000);
    expect(errorSpy).toHaveBeenCalledWith(
      '[EventCoordinator] tickLifecycle sweepClose failed',
      expect.objectContaining({
        eventId: 'evt-cancelled-cs',
        retryDelayMs: 15_000,
        error: 'storage I/O failure',
      })
    );

    const cancelTick = await coord.tickLifecycle(t0 + 60_000);
    expect(cancelTick.nextAlarmAtMs).toBeNull();
    expect(sealedModes).toEqual(['cancelled']);
    expect((await coord.getSnapshot('evt-cancelled-cs')).sealMode).toBe(
      'cancelled'
    );

    errorSpy.mockRestore();
    storage.close();
  });

  it('continues untouched rooms at +1s before backing off earlier failed rooms', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    let failRoom0 = true;
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(
          async ({ eventId, roomId, persistedCloseAtMs, mode }) => {
            if (roomId.endsWith('room-0000') && failRoom0) {
              throw new Error('room-0000 transient error');
            }
            return buildManifest(eventId, roomId, persistedCloseAtMs, mode);
          }
        ),
      },
    });

    const t0 = 1_760_000_000_000;
    coord.freezeExpectedRooms({
      eventId: 'evt-untouched-1',
      endsAtMs: t0 + 10_000,
      expectedRoomIds: [
        'evt-untouched-1:room-0000',
        'evt-untouched-1:room-0001',
        'evt-untouched-1:room-0002',
        'evt-untouched-1:room-0003',
      ],
      nowMs: t0,
    });

    const tick1 = await coord.tickLifecycle(t0 + 12_000, {
      maxRoomsPerSweep: 2,
    });
    expect(tick1.nextAlarmAtMs).toBe(t0 + 13_000);

    const tick2 = await coord.tickLifecycle(t0 + 13_000, {
      maxRoomsPerSweep: 2,
    });
    expect(tick2.nextAlarmAtMs).toBe(t0 + 13_000 + 15_000);

    failRoom0 = false;
    const tick3 = await coord.tickLifecycle(t0 + 28_000, {
      maxRoomsPerSweep: 2,
    });
    expect(tick3.nextAlarmAtMs).toBeNull();
    expect((await coord.getSnapshot('evt-untouched-1')).allRoomsSealed).toBe(
      true
    );
    storage.close();
  });

  it('computes failure backoff relative to sweep completion time', async () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const t0 = 1_760_000_000_000;
    let fakeClock = t0 + 12_000;
    const coord = new EventCoordinatorEngine({
      storage,
      roomClient: {
        sealRoom: vi.fn(async () => {
          // Simulate a slow 20s failing sweep (> 15s base backoff)
          fakeClock += 20_000;
          throw new Error('slow downstream timeout');
        }),
      },
    });

    coord.freezeExpectedRooms({
      eventId: 'evt-slow-fail',
      endsAtMs: t0 + 10_000,
      expectedRoomIds: ['evt-slow-fail:room-0000'],
      nowMs: t0,
    });

    const tick = await coord.tickLifecycle(fakeClock, {
      clock: () => fakeClock,
    });
    // Must schedule 15s after completion (t0 + 32s + 15s), not in the past (t0 + 12s + 15s)
    expect(tick.nextAlarmAtMs).toBe(t0 + 32_000 + 15_000);
    storage.close();
  });
});
