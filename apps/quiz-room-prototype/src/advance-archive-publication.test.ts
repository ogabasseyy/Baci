import { expect, it, vi } from 'vitest';
import { advanceArchivePublication } from './advance-archive-publication';
import { ArchiveRanking } from './archive-ranking';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

it('activates the pinned origin receipt without announcing materialization before the late scan', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  const eventId = 'event';
  const version = 'a'.repeat(64);
  const roomId = 'room';
  const checkpoint = vi.fn();
  const rank = new ArchiveRanking(db);
  const rpc = vi.fn().mockResolvedValue({
    archivePublicationVersion: version,
    archiveReadyForActivation: true,
  });
  const deps = {
    secret: 'test-secret',
    shards: 1,
    read: vi.fn(),
    rpc,
    materialize: vi.fn(),
    metadata: vi.fn(),
    markMaterialized: vi.fn(),
  };
  try {
    db.exec(
      'CREATE TABLE settlement_archive_metadata(event text PRIMARY KEY,metadata text)'
    );
    await advanceArchivePublication({
      db,
      rank,
      event: {
        eventId,
        expectedRoomIds: [roomId],
        persistedCloseAtMs: 1,
        sealMode: 'persisted_close',
        endsAtMs: 1,
        manifestChecksumSha256: version,
        allRoomsSealed: true,
      },
      first: {
        roomId,
        eventId,
        persistedCloseAtMs: 1,
        eventStatus: 'completed',
        sealMode: 'persisted_close',
        attemptCount: 0,
        answerCount: 0,
        batchIds: [],
        batchCount: 0,
        roomChecksumSha256: 'b'.repeat(64),
        archiveEvent: { merchantId: 'merchant', mode: 'live' },
      },
      version,
      state: { phase: 'metadata', cursor: 1, awards: [] },
      deps,
      checkpoint,
    });

    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      'activate_quiz_edge_archive_v3',
      {
        p_event_id: eventId,
        p_publication_version: version,
      }
    );
    expect(checkpoint).toHaveBeenCalledExactlyOnceWith('activation_privacy', 0);
    expect(deps.markMaterialized).not.toHaveBeenCalled();
  } finally {
    db.close();
  }
});
