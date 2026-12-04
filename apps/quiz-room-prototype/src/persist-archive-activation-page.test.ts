import { expect, it, vi } from 'vitest';
import { CoordinatorPrivacyStore } from './coordinator-privacy-store';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { persistArchiveActivationPage } from './persist-archive-activation-page';
import type { PublishedShardEventMetadata } from './result-shard';

it('publishes only with the terminal privacy checkpoint and rolls back a stale page', () => {
  const db = new NodeSqliteAdapter(':memory:');
  const eventId = 'event';
  const version = 'a'.repeat(64);
  const meta: PublishedShardEventMetadata = {
    eventId,
    merchantId: 'merchant',
    mode: 'live',
    eventStatus: 'completed',
    publishedAtMs: 1_000,
    endsAtMs: 1_000,
    participantCount: 1,
    top100: [],
    retentionExpiresAtMs: 60_000,
  };
  const deletedCustomerId = 'b8400000-0000-4000-8000-000000000001';
  const suppressedAttemptId = 'b8400000-0000-4000-8000-000000000002';
  const privacy = new CoordinatorPrivacyStore(db);
  const noModeration = {
    blockedAttemptIds: [],
    blockedCustomerIds: [],
    revision: 0,
  };
  try {
    db.exec(`
      CREATE TABLE settlement_archive_job(event TEXT PRIMARY KEY, state TEXT);
      CREATE TABLE settlement_archive_seals(room TEXT PRIMARY KEY);
      CREATE TABLE settlement_archive_metadata(event TEXT PRIMARY KEY);
      INSERT INTO settlement_archive_job VALUES ('event', '{}');
    `);
    const nextCursor = `deletedCustomer:${deletedCustomerId}` as const;
    const checkpoint = vi.fn((cursor: string | null) => cursor === null);
    persistArchiveActivationPage(
      db,
      {
        ...noModeration,
        deletedCustomerIds: [deletedCustomerId],
        suppressedAttemptIds: [],
        nextCursor,
      },
      meta,
      version,
      checkpoint
    );

    expect(checkpoint).toHaveBeenCalledExactlyOnceWith(nextCursor);
    expect(privacy.getOverlay(eventId)?.publishedEvents).toEqual({});
    const terminal = {
      ...noModeration,
      deletedCustomerIds: [],
      suppressedAttemptIds: [suppressedAttemptId],
      nextCursor: null,
    };
    expect(() =>
      persistArchiveActivationPage(db, terminal, meta, version, () => {
        throw new Error('Stale checkpoint');
      })
    ).toThrow('Stale checkpoint');
    expect(privacy.getOverlay(eventId)?.suppressedAttemptIds).toEqual([]);
    expect(privacy.getOverlay(eventId)?.publishedEvents).toEqual({});

    persistArchiveActivationPage(db, terminal, meta, version, checkpoint);
    expect(checkpoint).toHaveBeenLastCalledWith(null);
    expect(privacy.getOverlay(eventId)).toMatchObject({
      deletedCustomerIds: [deletedCustomerId],
      suppressedAttemptIds: [suppressedAttemptId],
      publishedEvents: { [eventId]: { publicationVersion: version } },
    });
  } finally {
    db.close();
  }
});
