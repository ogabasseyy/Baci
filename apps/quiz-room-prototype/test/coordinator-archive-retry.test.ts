import { describe, expect, it, vi } from 'vitest';
import { EventCoordinatorEngine } from '../src/coordinator';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import { buildManifest } from './coordinator-lifecycle.test-support';

describe('Coordinator archive checkpoint retries', () => {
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
});
