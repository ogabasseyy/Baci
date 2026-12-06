import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { EventCoordinatorEngine } from '../src/coordinator';
import { CoordinatorAlarmController } from '../src/coordinator-alarm-controller';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import { buildManifest } from './coordinator-lifecycle.test-support';

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }));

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

it.each([
  false,
  true,
])('continues room and control alarms while sealing (persisted source enrollment: %s)', async (enrolled) => {
  const { EventCoordinatorDO } = await import('../src/index');
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  let now = 1_750_000_000_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  onTestFinished(() => clock.mockRestore());
  const eventId = 'event';
  const engine = new EventCoordinatorEngine({
    storage,
    roomClient: {
      async sealRoom({ eventId, roomId, persistedCloseAtMs, mode }) {
        if (roomId.endsWith(':retry'))
          throw new Error('Transient seal failure');
        return buildManifest(eventId, roomId, persistedCloseAtMs, mode);
      },
    },
  });
  engine.freezeExpectedRooms({
    eventId,
    endsAtMs: now - 1,
    expectedRoomIds: ['event:done', 'event:retry'],
    nowMs: now - 100,
  });
  expect(
    engine.getControlState(eventId)?.sourceControlRequired
  ).toBeUndefined();
  const values = new Map<string, unknown>(
    enrolled ? [['source-control-event', eventId]] : []
  );
  let next: number | null = null;
  const ctxStorage = {
    getAlarm: async () => next,
    setAlarm: vi.fn(async (at: number | Date) => {
      next = Number(at);
    }),
    get: vi.fn((key: string) => Promise.resolve(values.get(key))),
    put: vi.fn((key: string, value: unknown) => {
      values.set(key, value);
      return Promise.resolve();
    }),
  };
  const archiveStep = vi.fn();
  const confirmAdmissionSource = vi.fn();
  const coordinator = Object.assign(
    Object.create(EventCoordinatorDO.prototype),
    {
      ctx: { storage: ctxStorage },
      engine,
      confirmAdmissionSource,
      archive: { pendingEvent: () => eventId, advance: archiveStep },
      alarmController: new CoordinatorAlarmController(ctxStorage, engine),
    }
  ) as InstanceType<typeof EventCoordinatorDO>;

  await coordinator.alarm();
  expect((await engine.getSnapshot(eventId)).sealedCount).toBe(1);
  expect(ctxStorage.setAlarm).toHaveBeenCalledExactlyOnceWith(now + 15_000);
  now += 15_000;
  next = null;
  await coordinator.alarm();
  expect(ctxStorage.setAlarm).toHaveBeenNthCalledWith(2, now + 30_000);
  expect(
    ctxStorage.get.mock.calls.filter(([key]) => key === 'source-control-event')
  ).toHaveLength(2);
  if (enrolled)
    expect(confirmAdmissionSource).toHaveBeenCalledExactlyOnceWith(eventId);
  else expect(confirmAdmissionSource).not.toHaveBeenCalled();
  expect(archiveStep).not.toHaveBeenCalled();
});
