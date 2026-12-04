import { expect, it, vi } from 'vitest';
import { ArchiveSettlement } from '../src/archive-settlement';
import { CoordinatorPrivacyStore } from '../src/coordinator-privacy-store';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';

it('keeps results staged through the regulatory check and resumable privacy scan', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    const eventId = 'regulatory-restore';
    const version = 'a'.repeat(64);
    const roomId = 'room';
    const now = 1000;
    db.exec(
      'INSERT INTO settlement_archive_job(id,event,state) VALUES(1,?,?)',
      eventId,
      JSON.stringify({
        phase: 'metadata',
        cursor: 1,
        version,
        sealsValidated: true,
        awards: ['winner'],
      })
    );
    db.exec(
      'INSERT INTO settlement_archive_seals(room,manifest) VALUES(?,?)',
      roomId,
      JSON.stringify({
        eventId,
        roomId,
        persistedCloseAtMs: now,
        sealMode: 'persisted_close',
        eventStatus: 'completed',
        archive: {},
        archiveEvent: { merchantId: 'm', mode: 'live' },
      })
    );
    const snapshot = {
      eventId,
      expectedRoomIds: [roomId],
      endsAtMs: now,
      persistedCloseAtMs: now,
      sealMode: 'persisted_close' as const,
      allRoomsSealed: true,
      manifestChecksumSha256: version,
    };
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        archivePublicationVersion: version,
        archiveReadyForActivation: false,
      })
      .mockResolvedValueOnce({
        archivePublicationVersion: version,
        archiveReadyForActivation: true,
      })
      .mockResolvedValueOnce({
        revision: 0,
        blockedAttemptIds: [],
        blockedCustomerIds: [],
        suppressedAttemptIds: [],
        deletedCustomerIds: ['b8400000-0000-4000-8000-000000000002'],
        nextCursor: 'deletedCustomer:b8400000-0000-4000-8000-000000000002',
      })
      .mockRejectedValueOnce(new Error('Privacy page unavailable'))
      .mockResolvedValueOnce({
        revision: 1,
        blockedAttemptIds: [],
        blockedCustomerIds: [],
        suppressedAttemptIds: ['b8400000-0000-4000-8000-000000000001'],
        deletedCustomerIds: [],
        nextCursor: null,
      })
      .mockResolvedValueOnce({
        revision: 1,
        blockedAttemptIds: [],
        blockedCustomerIds: [],
        suppressedAttemptIds: ['b8400000-0000-4000-8000-000000000001'],
        deletedCustomerIds: [
          'b8400000-0000-4000-8000-000000000001',
          'b8400000-0000-4000-8000-000000000002',
        ],
        nextCursor: null,
      })
      .mockResolvedValueOnce({ sealed: true, revision: 1 });
    const deps = {
      secret: 'key',
      shards: 1,
      read: vi.fn(),
      materialize: vi.fn(),
      metadata: vi.fn(),
      markMaterialized: vi.fn(),
      rpc,
    };

    await expect(job.advance(snapshot, deps)).rejects.toThrow(
      'Archive publication is not ready for activation'
    );
    expect(job.committedVersion(eventId)).toBeNull();
    expect(job.pendingEvent()).toBe(eventId);
    expect(
      new CoordinatorPrivacyStore(db).applyOverlay(eventId, null)
    ).toBeNull();

    await new ArchiveSettlement(db).advance(snapshot, deps);
    expect(job.committedVersion(eventId)).toBeNull();
    await new ArchiveSettlement(db).advance(snapshot, deps);
    await expect(job.advance(snapshot, deps)).rejects.toThrow(
      'Privacy page unavailable'
    );
    expect(job.committedVersion(eventId)).toBeNull();
    await new ArchiveSettlement(db).advance(snapshot, deps);
    expect(job.committedVersion(eventId)).toBeNull();
    await new ArchiveSettlement(db).advance(snapshot, deps);
    expect(job.committedVersion(eventId)).toBeNull();
    expect(rpc.mock.calls[4]?.[1]).toMatchObject({
      p_after_key: 'deletedCustomer:b8400000-0000-4000-8000-000000000002',
    });
    expect(rpc.mock.calls[5]?.[1]).toMatchObject({ p_after_key: null });
    await new ArchiveSettlement(db).advance(snapshot, deps);
    expect(job.committedVersion(eventId)).toBe(version);
    expect(
      new CoordinatorPrivacyStore(db).applyOverlay(eventId, null)
    ).toMatchObject({
      suppressedAttemptIds: ['b8400000-0000-4000-8000-000000000001'],
      deletedCustomerIds: [
        'b8400000-0000-4000-8000-000000000002',
        'b8400000-0000-4000-8000-000000000001',
      ],
    });
    expect(job.pendingEvent()).toBe(eventId);
    expect(deps.markMaterialized).not.toHaveBeenCalled();
    await new ArchiveSettlement(db).advance(snapshot, deps);
    expect(job.pendingEvent()).toBeNull();
    expect(rpc.mock.calls.slice(0, 2)).toEqual([
      [
        'activate_quiz_edge_archive_v3',
        { p_event_id: eventId, p_publication_version: version },
      ],
      [
        'activate_quiz_edge_archive_v3',
        { p_event_id: eventId, p_publication_version: version },
      ],
    ]);
    expect(deps.markMaterialized).toHaveBeenCalledOnce();
  } finally {
    db.close();
  }
});
