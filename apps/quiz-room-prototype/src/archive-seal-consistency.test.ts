import { expect, it } from 'vitest';
import {
  type ArchiveSealEvent,
  loadArchiveSeals,
} from './archive-seal-consistency';
import type { QuizRoomSealManifest } from './contracts';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

const event: ArchiveSealEvent = {
  eventId: 'event',
  expectedRoomIds: ['first', 'second'],
  persistedCloseAtMs: 3000,
  sealMode: 'scheduled_ends_at',
};

const baseline: QuizRoomSealManifest = {
  eventId: 'event',
  roomId: 'first',
  persistedCloseAtMs: 3000,
  eventStatus: 'completed',
  sealMode: 'scheduled_ends_at',
  attemptCount: 0,
  answerCount: 0,
  batchIds: [],
  batchCount: 0,
  roomChecksumSha256: 'a'.repeat(64),
  archiveEvent: { merchantId: 'merchant', mode: 'live' },
  archive: {
    archiveKey: 'fixture-key',
    archiveSha256: 'b'.repeat(64),
    signature: 'verified-separately',
  },
};

it.each([
  ['status', { eventStatus: 'cancelled' }],
  ['seal mode', { sealMode: 'persisted_close' }],
  ['merchant', { archiveEvent: { merchantId: 'different', mode: 'live' } }],
  ['game mode', { archiveEvent: { merchantId: 'merchant', mode: 'test' } }],
  ['room ID', { roomId: 'unexpected' }],
] as const)('rejects a second room with mismatched %s', (_label, mismatch) => {
  const db = new NodeSqliteAdapter(':memory:');
  try {
    db.exec(
      'CREATE TABLE settlement_archive_seals(room TEXT PRIMARY KEY,manifest TEXT NOT NULL)'
    );
    db.exec(
      'INSERT INTO settlement_archive_seals VALUES(?,?)',
      'first',
      JSON.stringify(baseline)
    );
    db.exec(
      'INSERT INTO settlement_archive_seals VALUES(?,?)',
      'second',
      JSON.stringify({
        ...baseline,
        roomId: 'second',
        ...mismatch,
      })
    );

    expect(() => loadArchiveSeals(db, event, true)).toThrow(
      'Room archive seal disagrees with the coordinator'
    );
    const resumed = loadArchiveSeals(db, event, false);
    expect(() => resumed.sealFor('second')).toThrow(
      'Room archive seal disagrees with the coordinator'
    );
  } finally {
    db.close();
  }
});
