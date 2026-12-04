import { expect, it, vi } from 'vitest';
import { type ArchiveEvent, ArchiveSettlement } from './archive-settlement';
import { archiveSignaturePayload } from './archive-signature-payload';
import type { QuizRoomSealManifest } from './contracts';
import { hmacSha256Base64Url } from './crypto';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

const seal: QuizRoomSealManifest = {
  eventId: 'event',
  roomId: 'room',
  persistedCloseAtMs: 2000,
  eventStatus: 'cancelled',
  sealMode: 'cancelled',
  attemptCount: 0,
  answerCount: 0,
  batchIds: [],
  batchCount: 0,
  roomChecksumSha256: 'a'.repeat(64),
  archiveEvent: { merchantId: 'merchant', mode: 'live' },
};

async function signedSeal(roomId = seal.roomId): Promise<QuizRoomSealManifest> {
  const room = { ...seal, roomId };
  const archiveKey = `sealed-root/${roomId}`;
  const archiveSha256 = 'b'.repeat(64);
  const signature = await hmacSha256Base64Url(
    archiveSignaturePayload(room, archiveKey, archiveSha256),
    'fixture'
  );
  return { ...room, archive: { archiveKey, archiveSha256, signature } };
}

const event: ArchiveEvent = {
  eventId: seal.eventId,
  endsAtMs: 2000,
  persistedCloseAtMs: seal.persistedCloseAtMs,
  sealMode: seal.sealMode,
  expectedRoomIds: [seal.roomId],
  manifestChecksumSha256: 'c'.repeat(64),
  allRoomsSealed: true,
};

function services() {
  return {
    shards: 1,
    secret: 'fixture',
    read: vi.fn(),
    rpc: vi.fn().mockResolvedValue({
      archiveMerchantId: 'merchant',
      archiveMode: 'live',
    }),
    materialize: vi.fn(),
    metadata: vi.fn(),
    markMaterialized: vi.fn(),
  };
}

it('retries completion reporting without undoing the published shard tombstone', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    job.record(await signedSeal());
    const deps = services();
    deps.markMaterialized.mockRejectedValueOnce(new Error('Shard unavailable'));

    await job.advance(event, deps);
    await job.advance(event, deps);
    await job.advance(event, deps);
    expect(job.publishedEvent(event.eventId)).toBeNull();
    await job.advance(event, deps);
    const published = {
      eventStatus: 'cancelled',
      publishedAtMs: seal.persistedCloseAtMs,
      publicationVersion: event.manifestChecksumSha256,
    };
    expect(job.publishedEvent(event.eventId)).toEqual(published);
    expect(deps.markMaterialized).not.toHaveBeenCalled();
    await expect(job.advance(event, deps)).rejects.toThrow('Shard unavailable');
    expect(job.publishedEvent(event.eventId)).toEqual(published);
    expect(job.pendingEvent()).toBe(event.eventId);

    const resumed = new ArchiveSettlement(db);
    await resumed.advance(event, deps);
    expect(resumed.pendingEvent()).toBeNull();
    expect(resumed.publishedEvent(event.eventId)).toEqual(published);
    expect(deps.metadata).toHaveBeenCalledOnce();
    expect(deps.markMaterialized).toHaveBeenNthCalledWith(2, event.eventId, 0);
    expect(deps.rpc).toHaveBeenCalledWith(
      'get_quiz_edge_reconciliation_status_v2',
      { p_event_id: event.eventId }
    );
    expect(deps.read).not.toHaveBeenCalled();
  } finally {
    db.close();
  }
});

it('keeps a checkpoint bound to its original manifest version', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    job.record(await signedSeal());
    const deps = services();

    await job.advance(event, deps);
    await expect(
      job.advance(
        {
          ...event,
          manifestChecksumSha256: 'd'.repeat(64),
        },
        deps
      )
    ).rejects.toThrow('Archive settlement publication version changed');
    expect(job.pendingEvent()).toBe(event.eventId);
    expect(deps.metadata).not.toHaveBeenCalled();
    await job.advance(event, deps);
    await job.advance(event, deps);
    expect(deps.metadata).toHaveBeenCalledOnce();
  } finally {
    db.close();
  }
});

it('refuses a cancelled tombstone when a later room receipt signature is invalid', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    job.record(await signedSeal());
    const second = await signedSeal('room-2');
    if (!second.archive) throw new Error('Missing fixture receipt');
    job.record({
      ...second,
      archive: { ...second.archive, archiveSha256: 'e'.repeat(64) },
    });
    const deps = services();
    const cancelled = {
      ...event,
      expectedRoomIds: [seal.roomId, second.roomId],
    };

    await job.advance(cancelled, deps);
    await job.advance(cancelled, deps);
    await expect(job.advance(cancelled, deps)).rejects.toThrow(
      'Invalid signed room seal'
    );
    expect(job.publishedEvent(event.eventId)).toBeNull();
    expect(deps.metadata).not.toHaveBeenCalled();
    expect(deps.markMaterialized).not.toHaveBeenCalled();
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.rpc).toHaveBeenCalledWith(
      'get_quiz_edge_reconciliation_status_v2',
      { p_event_id: event.eventId }
    );
  } finally {
    db.close();
  }
});

it('does not publish a cancelled tombstone for rooms that disagree on the sealed close', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    job.record(await signedSeal());
    const second = await signedSeal('room-2');
    job.record({ ...second, persistedCloseAtMs: seal.persistedCloseAtMs + 1 });
    const deps = services();

    await expect(
      job.advance(
        {
          ...event,
          expectedRoomIds: [seal.roomId, second.roomId],
        },
        deps
      )
    ).rejects.toThrow('Room archive seal disagrees with the coordinator');
    expect(deps.metadata).not.toHaveBeenCalled();
    expect(deps.rpc).not.toHaveBeenCalled();
    expect(deps.read).not.toHaveBeenCalled();
  } finally {
    db.close();
  }
});

it('validates older pinned checkpoints without a seal consistency receipt', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    job.record(await signedSeal());
    const second = await signedSeal('room-2');
    job.record({ ...second, persistedCloseAtMs: seal.persistedCloseAtMs + 1 });
    db.exec(
      'UPDATE settlement_archive_job SET state=? WHERE event=?',
      JSON.stringify({
        phase: 'cancelled_metadata',
        cursor: 0,
        awards: [],
        version: event.manifestChecksumSha256,
      }),
      event.eventId
    );
    const deps = services();

    await expect(
      job.advance(
        { ...event, expectedRoomIds: [seal.roomId, second.roomId] },
        deps
      )
    ).rejects.toThrow('Room archive seal disagrees with the coordinator');
    expect(deps.metadata).not.toHaveBeenCalled();
  } finally {
    db.close();
  }
});

it('resumes a pending exclusion capture before reading any archive rows', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    const room = {
      ...(await signedSeal()),
      eventStatus: 'completed' as const,
      sealMode: 'persisted_close' as const,
    };
    job.record(room);
    db.exec(
      'UPDATE settlement_archive_job SET state=? WHERE event=?',
      JSON.stringify({
        phase: 'exclusions',
        cursor: 0,
        awards: [],
        sealsValidated: true,
      }),
      event.eventId
    );
    const deps = services();
    deps.rpc
      .mockResolvedValueOnce({ pending: true })
      .mockResolvedValueOnce({ pending: true })
      .mockResolvedValueOnce({
        blockedAttemptIds: ['excluded-attempt'],
        blockedCustomerIds: [],
        deletedCustomerIds: [],
        suppressedAttemptIds: [],
        nextCursor: null,
      });
    const completedEvent = { ...event, sealMode: room.sealMode };

    await job.advance(completedEvent, deps);
    await new ArchiveSettlement(db).advance(completedEvent, deps);
    expect(job.committedVersion(event.eventId)).toBeNull();
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.materialize).not.toHaveBeenCalled();

    await job.advance(completedEvent, deps);
    expect(deps.rpc.mock.calls).toEqual(
      Array.from({ length: 3 }, () => [
        'read_quiz_edge_exclusions_v3',
        {
          p_event_id: event.eventId,
          p_publication_version: event.manifestChecksumSha256,
          p_after_key: null,
          p_limit: 500,
        },
      ])
    );
    expect(db.exec('SELECT kind,id FROM archive_exclusions').rows).toEqual([
      { kind: 'attempt', id: 'excluded-attempt' },
    ]);
  } finally {
    db.close();
  }
});
