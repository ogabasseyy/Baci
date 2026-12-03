import { expect, it, vi } from 'vitest';
import { type ArchiveEvent, ArchiveSettlement } from './archive-settlement';
import type { QuizRoomSealManifest } from './contracts';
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
  archive: {
    archiveKey: 'sealed-root',
    archiveSha256: 'b'.repeat(64),
    signature: 'unused-by-cancellation',
  },
};

const event: ArchiveEvent = {
  eventId: seal.eventId,
  endsAtMs: 2000,
  expectedRoomIds: [seal.roomId],
  manifestChecksumSha256: 'c'.repeat(64),
  allRoomsSealed: true,
};

function services() {
  return {
    shards: 1,
    secret: 'fixture',
    read: vi.fn(),
    rpc: vi.fn(),
    materialize: vi.fn(),
    metadata: vi.fn(),
    markMaterialized: vi.fn(),
  };
}

it('resumes the completion marker after a failed write without repeating the shard tombstone', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    job.record(seal);
    const deps = services();
    deps.markMaterialized.mockRejectedValueOnce(new Error('Shard unavailable'));

    await job.advance(event, deps);
    await job.advance(event, deps);
    await expect(job.advance(event, deps)).rejects.toThrow('Shard unavailable');
    expect(job.publishedEvent(event.eventId)).toBeNull();
    expect(job.pendingEvent()).toBe(event.eventId);

    const resumed = new ArchiveSettlement(db);
    await resumed.advance(event, deps);
    expect(resumed.pendingEvent()).toBeNull();
    expect(resumed.publishedEvent(event.eventId)).toEqual({
      eventStatus: 'cancelled',
      publishedAtMs: seal.persistedCloseAtMs,
      publicationVersion: event.manifestChecksumSha256,
    });
    expect(deps.metadata).toHaveBeenCalledOnce();
    expect(deps.markMaterialized).toHaveBeenNthCalledWith(2, event.eventId, 0);
    expect(deps.rpc).not.toHaveBeenCalled();
    expect(deps.read).not.toHaveBeenCalled();
  } finally {
    db.close();
  }
});

it('keeps a checkpoint bound to its original manifest version', async () => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    const job = new ArchiveSettlement(db);
    job.record(seal);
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
    expect(deps.metadata).toHaveBeenCalledOnce();
  } finally {
    db.close();
  }
});
