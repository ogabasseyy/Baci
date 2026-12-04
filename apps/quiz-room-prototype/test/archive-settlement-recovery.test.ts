import { expect, it, vi } from 'vitest';
import { ArchiveSettlement } from '../src/archive-settlement';
import type { QuizRoomSealManifest } from '../src/contracts';
import { CoordinatorPrivacyStore } from '../src/coordinator-privacy-store';
import { NodeSqliteAdapter } from '../src/node-sqlite-adapter';
import { finishRoomArchive, initialArchiveProgress } from '../src/room-archive';

it('rolls back exclusion writes from a concurrent stale settlement step', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    const eventId = 'event';
    db.exec(
      'INSERT INTO settlement_archive_job(id,event,state) VALUES(1,?,?)',
      eventId,
      JSON.stringify({ phase: 'exclusions', cursor: 0, awards: [] })
    );
    db.exec(
      'INSERT INTO settlement_archive_seals(room,manifest) VALUES(?,?)',
      'empty',
      JSON.stringify({
        eventId,
        roomId: 'empty',
        persistedCloseAtMs: 1000,
        sealMode: 'persisted_close',
        eventStatus: 'completed',
        archive: {},
        archiveEvent: { merchantId: 'm', mode: 'live' },
      })
    );
    const snapshot = {
      eventId,
      expectedRoomIds: ['empty'],
      endsAtMs: 1000,
      persistedCloseAtMs: 1000,
      sealMode: 'persisted_close' as const,
      allRoomsSealed: true,
      manifestChecksumSha256: 'a'.repeat(64),
    };
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const page = (blockedAttemptIds: string[]) => ({
      blockedAttemptIds,
      deletedCustomerIds: [],
      blockedCustomerIds: [],
      suppressedAttemptIds: [],
      nextCursor: null,
    });
    let calls = 0;
    const deps = {
      secret: 'key',
      shards: 1,
      read: vi.fn(),
      materialize: vi.fn(),
      metadata: vi.fn(),
      markMaterialized: vi.fn(),
      rpc: vi.fn().mockImplementation(async (name: string) => {
        if (name === 'get_quiz_edge_reconciliation_status_v2')
          return { archiveMerchantId: 'm', archiveMode: 'live' };
        calls++;
        if (calls === 1) {
          await gate;
          return page(['stale']);
        }
        return page(['winner']);
      }),
    };
    const stale = job.advance(snapshot, deps);
    await job.advance(snapshot, deps);
    release();
    await expect(stale).rejects.toThrow('Archive settlement step changed');
    expect(db.exec('SELECT id FROM archive_exclusions').rows).toEqual([
      { id: 'winner' },
    ]);
  } finally {
    db.close();
  }
});

it.each([
  ['exclusions', false],
  ['metadata', false],
  ['exclusions', true],
])('publishes an empty cancellation from %s (cancelled seal: %s)', async (phase, sealedCancelled) => {
  const db = new NodeSqliteAdapter(':memory:');
  const job = new ArchiveSettlement(db);
  let body = '';
  const bucket = {
    async put(_key: string, value: string) {
      body = value;
    },
    async get() {
      return { size: Buffer.byteLength(body), text: async () => body };
    },
  };
  const seal: QuizRoomSealManifest = {
    roomId: 'empty',
    eventId: 'event',
    persistedCloseAtMs: Date.now(),
    eventStatus: sealedCancelled ? 'cancelled' : 'completed',
    sealMode: sealedCancelled ? 'cancelled' : 'scheduled_ends_at',
    attemptCount: 0,
    answerCount: 0,
    batchIds: [],
    batchCount: 0,
    roomChecksumSha256: 'b'.repeat(64),
    archiveEvent: { merchantId: 'm', mode: 'live' },
  };
  job.record({
    ...seal,
    archive: await finishRoomArchive(
      bucket,
      'key',
      seal,
      initialArchiveProgress
    ),
  });
  if (phase === 'metadata') {
    db.exec(
      'UPDATE settlement_archive_job SET state=? WHERE event=?',
      JSON.stringify({ phase, cursor: 1, awards: ['stale'] }),
      seal.eventId
    );
    db.exec(
      'INSERT INTO settlement_archive_metadata(event,metadata) VALUES(?,?)',
      seal.eventId,
      JSON.stringify({
        eventStatus: 'completed',
        publicationVersion: 'a'.repeat(64),
        participantCount: 1,
        top100: [{ leaderboardUsername: 'Must not republish' }],
      })
    );
  }
  const metadata = vi.fn();
  const read = vi.fn(async () => body);
  const materialize = vi.fn();
  const rpc = vi
    .fn()
    .mockImplementation((name: string) =>
      name === 'get_quiz_edge_reconciliation_status_v2'
        ? Promise.resolve({ archiveMerchantId: 'm', archiveMode: 'live' })
        : Promise.reject(new Error('Unexpected award request'))
    );
  const snapshot = {
    eventId: 'event',
    expectedRoomIds: ['empty'],
    endsAtMs: seal.persistedCloseAtMs,
    persistedCloseAtMs: seal.persistedCloseAtMs,
    sealMode: seal.sealMode,
    allRoomsSealed: true,
    manifestChecksumSha256: 'a'.repeat(64),
    cancelled: !sealedCancelled,
  };
  const deps = {
    secret: 'key',
    shards: 1,
    read,
    rpc,
    metadata,
    markMaterialized: vi.fn(),
    materialize,
  };
  for (let n = 0; n < 10 && job.pendingEvent(); n++)
    await job.advance(snapshot, deps);
  expect(rpc).toHaveBeenCalledExactlyOnceWith(
    'get_quiz_edge_reconciliation_status_v2',
    { p_event_id: 'event' }
  );
  expect(job.publishedEvent('event')).toMatchObject({
    eventStatus: 'cancelled',
    publicationVersion: snapshot.manifestChecksumSha256,
  });
  expect(read).not.toHaveBeenCalled();
  expect(materialize).not.toHaveBeenCalled();
  expect(metadata).toHaveBeenCalledExactlyOnceWith(
    0,
    expect.objectContaining({
      eventStatus: 'cancelled',
      participantCount: 0,
      top100: [],
    })
  );
  db.close();
});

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
        suppressedAttemptIds: [],
        deletedCustomerIds: ['b8400000-0000-4000-8000-000000000002'],
        nextCursor: 'deletedCustomer:b8400000-0000-4000-8000-000000000002',
      })
      .mockRejectedValueOnce(new Error('Privacy page unavailable'))
      .mockResolvedValueOnce({
        suppressedAttemptIds: ['b8400000-0000-4000-8000-000000000001'],
        deletedCustomerIds: [],
        nextCursor: null,
      });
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
    expect(job.committedVersion(eventId)).toBe(version);
    expect(
      new CoordinatorPrivacyStore(db).applyOverlay(eventId, null)
    ).toMatchObject({
      suppressedAttemptIds: ['b8400000-0000-4000-8000-000000000001'],
      deletedCustomerIds: ['b8400000-0000-4000-8000-000000000002'],
    });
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
    expect(deps.materialize).not.toHaveBeenCalled();
  } finally {
    db.close();
  }
});
