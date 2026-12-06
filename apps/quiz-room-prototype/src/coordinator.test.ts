import { describe, expect, it, vi } from 'vitest';
import { buildManifest } from '../test/coordinator-lifecycle.test-support';
import {
  createEmptyControlState,
  QuizControlStateStore,
} from './control-state';
import { EventCoordinatorEngine } from './coordinator';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID_2 = '22222222-2222-4222-8222-222222222222';

describe('EventCoordinatorEngine privacy state', () => {
  it('supports append and replace modes while preserving cancelledEvents and publishedEvents marker', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const engine = new EventCoordinatorEngine({
      storage,
      roomClient: { sealRoom: vi.fn() },
    });

    engine.setControlState(EVENT_ID, {
      ...createEmptyControlState(1_000, 5),
      cancelledEvents: { 'evt-cancelled': { cancelledAtMs: 900 } },
    });

    const first = engine.mergePrivacyState(
      EVENT_ID,
      ['att-1'],
      ['cust-1'],
      2_000,
      'append',
      10_000,
      'completed'
    );
    expect(first.version).toBe(5);
    expect(first.suppressedAttemptIds).toEqual(['att-1']);
    expect(first.deletedCustomerIds).toEqual(['cust-1']);
    expect(first.cancelledEvents).toEqual({
      'evt-cancelled': { cancelledAtMs: 900 },
    });
    expect(first.publishedEvents[EVENT_ID]).toEqual({
      publishedAtMs: 2_000,
      eventStatus: 'completed',
    });

    const appended = engine.mergePrivacyState(
      EVENT_ID,
      ['att-1', 'att-2'],
      ['cust-2'],
      3_000,
      'append',
      10_000
    );
    expect(appended.version).toBe(5);
    expect(appended.suppressedAttemptIds).toEqual(['att-1', 'att-2']);
    expect(appended.deletedCustomerIds).toEqual(['cust-1', 'cust-2']);
    expect(appended.publishedEvents[EVENT_ID]).toEqual({
      publishedAtMs: 2_000,
      eventStatus: 'completed',
    });

    // Authoritative control-state version 6 is NOT rejected by prior edge
    // privacy merges and does NOT erase merged edge privacy/publish state.
    const authRes = engine.setControlState(EVENT_ID, {
      ...createEmptyControlState(3_500, 6),
      cancelledEvents: { 'evt-auth-cancelled': { cancelledAtMs: 3_500 } },
    });
    expect(authRes.applied).toBe(true);
    expect(authRes.snapshot.version).toBe(6);
    expect(authRes.snapshot.suppressedAttemptIds).toEqual(['att-1', 'att-2']);
    expect(authRes.snapshot.deletedCustomerIds).toEqual(['cust-1', 'cust-2']);
    expect(authRes.snapshot.publishedEvents[EVENT_ID]).toEqual({
      publishedAtMs: 2_000,
      eventStatus: 'completed',
    });

    const replaced = engine.mergePrivacyState(
      EVENT_ID,
      ['att-3'],
      [],
      4_000,
      'replace',
      10_000,
      'cancelled'
    );
    expect(replaced.version).toBe(6);
    expect(replaced.suppressedAttemptIds).toEqual(['att-3']);
    expect(replaced.deletedCustomerIds).toEqual([]);
    expect(replaced.publishedEvents[EVENT_ID]).toEqual({
      publishedAtMs: 2_000,
      eventStatus: 'cancelled',
    });
    storage.close();
  });

  it('purges expired privacy state and returns nextExpiryMs for active retention entries', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const engine = new EventCoordinatorEngine({
      storage,
      roomClient: { sealRoom: vi.fn() },
    });

    engine.mergePrivacyState(
      EVENT_ID,
      ['att-expired'],
      ['cust-expired'],
      1_000,
      'append',
      5_000,
      'completed'
    );
    engine.mergePrivacyState(
      EVENT_ID_2,
      ['att-active'],
      ['cust-active'],
      1_000,
      'append',
      20_000,
      'completed'
    );

    const purged = engine.purgeExpiredPrivacyState(6_000);
    expect(purged.purgedEventIds).toEqual([EVENT_ID]);
    expect(purged.nextExpiryMs).toBe(20_000);

    const expiredState = engine.getControlState(EVENT_ID);
    expect(expiredState?.suppressedAttemptIds).toEqual([]);
    expect(expiredState?.deletedCustomerIds).toEqual([]);
    expect(expiredState?.publishedEvents[EVENT_ID]?.eventStatus).toBe(
      'completed'
    );

    const activeState = engine.getControlState(EVENT_ID_2);
    expect(activeState?.suppressedAttemptIds).toEqual(['att-active']);
    expect(activeState?.deletedCustomerIds).toEqual(['cust-active']);
    storage.close();
  });

  it('propagates monotonic privacyRevision so same-millisecond merges are accepted by shard stores', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const engine = new EventCoordinatorEngine({
      storage,
      roomClient: { sealRoom: vi.fn() },
    });
    const store = new QuizControlStateStore(createEmptyControlState(1_000, 1));

    const snap1 = engine.mergePrivacyState(
      EVENT_ID,
      ['att-1'],
      [],
      2_000,
      'append',
      10_000,
      'completed'
    );
    const snap2 = engine.mergePrivacyState(
      EVENT_ID,
      ['att-2'],
      ['cust-2'],
      2_000,
      'append',
      10_000
    );

    expect(snap1.privacyRevision).toBe(1);
    expect(snap2.privacyRevision).toBe(2);
    expect(store.applySnapshot({ ...snap1, version: 1 })).toBe(true);
    expect(store.applySnapshot({ ...snap2, version: 1 })).toBe(true);
    expect(store.isCustomerDeleted('cust-2')).toBe(true);
    storage.close();
  });
});

it('clears a durable retry when a direct sweep seals the event', async ({
  onTestFinished,
}) => {
  const storage = new NodeSqliteAdapter();
  onTestFinished(() => storage.close());
  const now = 1_760_000_000_000;
  const engine = new EventCoordinatorEngine({
    storage,
    roomClient: {
      sealRoom: vi
        .fn<import('./coordinator').CoordinatorRoomClient['sealRoom']>()
        .mockRejectedValueOnce(new Error('temporary room error'))
        .mockImplementation(
          async ({ eventId, roomId, persistedCloseAtMs, mode }) =>
            buildManifest(eventId, roomId, persistedCloseAtMs, mode)
        ),
    },
  });
  engine.freezeExpectedRooms({
    eventId: EVENT_ID,
    endsAtMs: now,
    expectedRoomIds: ['room'],
    nowMs: now - 1,
  });
  const retries = () =>
    storage.exec(
      'SELECT * FROM coordinator_seal_retry WHERE event_id = ?',
      EVENT_ID
    ).rows;
  expect(await engine.tickLifecycle(now)).toEqual({
    nextAlarmAtMs: now + 15_000,
  });
  expect(retries()).toHaveLength(1);

  let rejectSweep: (reason: Error) => void = vi.fn();
  const delayedSweep = new Promise<
    Awaited<ReturnType<typeof engine.sweepClose>>
  >((_resolve, reject) => {
    rejectSweep = reject;
  });
  vi.spyOn(engine, 'sweepClose').mockReturnValueOnce(delayedSweep);
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const pendingAlarm = engine.tickLifecycle(now + 15_000);
  const sealed = await engine.sweepClose({
    eventId: EVENT_ID,
    nowMs: now + 15_001,
  });
  expect(sealed.manifestChecksumSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(retries()).toEqual([]);

  rejectSweep(new Error('stale sweep failed after completion'));
  await expect(pendingAlarm).resolves.toEqual({ nextAlarmAtMs: null });
  expect(retries()).toEqual([]);
});
