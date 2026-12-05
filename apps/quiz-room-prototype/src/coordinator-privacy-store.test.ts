import { describe, expect, it } from 'vitest';
import { createEmptyControlState } from './control-state';
import { CoordinatorPrivacyStore } from './coordinator-privacy-store';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID_2 = '22222222-2222-4222-8222-222222222222';

describe('CoordinatorPrivacyStore', () => {
  it('returns authoritative state unchanged when overlay is absent and overlays unions when present', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const store = new CoordinatorPrivacyStore(storage);
    const auth = {
      ...createEmptyControlState(1_000, 3),
      suppressedAttemptIds: ['att-auth'],
    };

    expect(store.getOverlay(EVENT_ID)).toBeNull();
    expect(store.applyOverlay(EVENT_ID, null)).toBeNull();
    expect(store.applyOverlay(EVENT_ID, auth)).toEqual(auth);

    const merged = store.mergePrivacyState({
      eventId: EVENT_ID,
      authoritative: auth,
      suppressedAttemptIds: ['att-edge'],
      deletedCustomerIds: ['cust-1'],
      updatedAtMs: 2_000,
      mode: 'append',
      retentionExpiresAtMs: 10_000,
      publishedStatus: 'completed',
      publishedAtMs: 1_500,
    });
    expect(merged.version).toBe(3);
    expect(merged.privacyRevision).toBe(1);
    expect(merged.suppressedAttemptIds).toEqual(['att-auth', 'att-edge']);
    expect(merged.deletedCustomerIds).toEqual(['cust-1']);
    expect(merged.publishedEvents[EVENT_ID]).toEqual({
      publishedAtMs: 1_500,
      eventStatus: 'completed',
    });
    storage.close();
  });

  it.each([
    undefined,
    'a'.repeat(64),
  ])('lets origin lift a regulatory hold with publication version %s', (version) => {
    const storage = new NodeSqliteAdapter(':memory:');
    const store = new CoordinatorPrivacyStore(storage);
    const initial = {
      eventId: EVENT_ID,
      authoritative: null,
      suppressedAttemptIds: [],
      deletedCustomerIds: [],
      updatedAtMs: 1_000,
    };
    store.mergePrivacyState({
      ...initial,
      publishedStatus: 'completed',
      publicationVersion: version,
    });
    store.mergePrivacyState({
      ...initial,
      updatedAtMs: 2_000,
      publishedStatus: 'cancelled',
    });
    if (version) {
      const delayedArchiveWrite = store.mergePrivacyState({
        ...initial,
        publishedStatus: 'completed',
        publicationVersion: version,
      });
      expect(delayedArchiveWrite.publishedEvents[EVENT_ID]?.eventStatus).toBe(
        'cancelled'
      );
    }
    const restored = store.mergePrivacyState({
      ...initial,
      updatedAtMs: 3_000,
      publishedStatus: 'completed',
    });
    expect(restored.publishedEvents[EVENT_ID]?.eventStatus).toBe('completed');
    expect(restored.publishedEvents[EVENT_ID]?.publicationVersion).toBe(
      version
    );
    storage.close();
  });

  it('supports replace mode and purges expired privacy overlays while reporting nextExpiryMs', () => {
    const storage = new NodeSqliteAdapter(':memory:');
    const store = new CoordinatorPrivacyStore(storage);

    store.mergePrivacyState({
      eventId: EVENT_ID,
      authoritative: null,
      suppressedAttemptIds: ['att-1', 'att-2'],
      deletedCustomerIds: ['cust-1'],
      updatedAtMs: 1_000,
      mode: 'append',
      retentionExpiresAtMs: 5_000,
      publishedStatus: 'completed',
    });
    store.mergePrivacyState({
      eventId: EVENT_ID_2,
      authoritative: null,
      suppressedAttemptIds: ['att-keep'],
      deletedCustomerIds: ['cust-keep'],
      updatedAtMs: 1_000,
      mode: 'append',
      retentionExpiresAtMs: 20_000,
    });

    const replaced = store.mergePrivacyState({
      eventId: EVENT_ID,
      authoritative: null,
      suppressedAttemptIds: ['att-only'],
      deletedCustomerIds: [],
      updatedAtMs: 2_000,
      mode: 'replace',
      retentionExpiresAtMs: 5_000,
    });
    expect(replaced.privacyRevision).toBe(2);
    expect(replaced.suppressedAttemptIds).toEqual(['att-only']);
    expect(replaced.deletedCustomerIds).toEqual([]);

    const purged = store.purgeExpiredPrivacyState(6_000);
    expect(purged.purgedEventIds).toEqual([EVENT_ID]);
    expect(purged.nextExpiryMs).toBe(20_000);
    expect(store.getOverlay(EVENT_ID)?.suppressedAttemptIds).toEqual([]);
    expect(store.getOverlay(EVENT_ID_2)?.suppressedAttemptIds).toEqual([
      'att-keep',
    ]);
    storage.close();
  });
});

it('keeps event-scoped archive exclusions across privacy replacement until expiry', ({
  onTestFinished,
}) => {
  const storage = new NodeSqliteAdapter(':memory:');
  onTestFinished(() => storage.close());
  const store = new CoordinatorPrivacyStore(storage);
  const input = {
    eventId: EVENT_ID,
    authoritative: createEmptyControlState(1000),
    suppressedAttemptIds: [],
    deletedCustomerIds: [],
    updatedAtMs: 1000,
    retentionExpiresAtMs: 10_000,
  };
  store.mergePrivacyState({
    ...input,
    archiveBlockedAttemptIds: ['old-attempt'],
  });
  store.mergePrivacyState({
    ...input,
    archiveBlockedCustomerIds: ['blocked-customer'],
  });
  const merged = store.mergePrivacyState({ ...input, mode: 'replace' });
  expect(merged.archiveModeration).toEqual({
    eventId: EVENT_ID,
    revision: 3,
    blockedAttemptIds: ['old-attempt'],
    blockedCustomerIds: ['blocked-customer'],
  });
  expect(
    store.applyOverlay(EVENT_ID_2, input.authoritative)?.archiveModeration
  ).toBeUndefined();
  store.purgeExpiredPrivacyState(10_000);
  expect(
    store.applyOverlay(EVENT_ID, input.authoritative)?.archiveModeration
  ).toEqual({
    eventId: EVENT_ID,
    revision: 4,
    blockedAttemptIds: [],
    blockedCustomerIds: [],
  });
});
