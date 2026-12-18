import { expect, it, vi } from 'vitest';
import { ArchiveRanking } from './archive-ranking';
import { archiveResultMetadata } from './archive-result-metadata';
import type { QuizRoomSealManifest } from './contracts';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

const seal: QuizRoomSealManifest = {
  eventId: 'event',
  roomId: 'room',
  persistedCloseAtMs: 2000,
  eventStatus: 'completed',
  sealMode: 'scheduled_ends_at',
  attemptCount: 1,
  answerCount: 1,
  batchIds: [],
  batchCount: 0,
  roomChecksumSha256: 'a'.repeat(64),
  archiveEvent: { merchantId: 'merchant', mode: 'live' },
};

function setup() {
  const db = new NodeSqliteAdapter(':memory:');
  db.exec(
    'CREATE TABLE settlement_archive_metadata(event TEXT PRIMARY KEY,metadata TEXT NOT NULL)'
  );
  const ranking = new ArchiveRanking(db);
  ranking.add([
    {
      attemptId: 'attempt',
      customerId: 'customer',
      userId: 'user',
      merchantId: 'merchant',
      leaderboardUsername: 'Player',
      status: 'submitted',
      score: 1,
      elapsedMs: 500,
      submittedAtMs: 1800,
      blocked: false,
      deleted: false,
      totalQuestions: 1,
    },
  ]);
  return { db, ranking };
}

it('reuses rankings within one version and replaces metadata for a fresh version', () => {
  const { db, ranking } = setup();
  try {
    const count = vi.spyOn(ranking, 'count');
    const first = archiveResultMetadata(
      db,
      ranking,
      seal,
      'first',
      2000,
      false
    );
    expect(first).toMatchObject({
      publicationVersion: 'first',
      participantCount: 1,
      top100: [{ rank: 1, attemptId: 'attempt', totalTimeSeconds: 0.5 }],
    });
    ranking.exclude(['attempt']);
    expect(
      archiveResultMetadata(db, ranking, seal, 'first', 2000, false)
    ).toEqual(first);
    expect(count).toHaveBeenCalledOnce();

    const fresh = archiveResultMetadata(
      db,
      ranking,
      seal,
      'second',
      2000,
      false
    );
    expect(fresh).toMatchObject({
      publicationVersion: 'second',
      participantCount: 0,
      top100: [],
    });
    expect(
      archiveResultMetadata(db, ranking, seal, 'second', 2000, false)
    ).toEqual(fresh);
    expect(count).toHaveBeenCalledTimes(2);
  } finally {
    db.close();
  }
});

it('omits cached identities and counts when the same publication is cancelled', () => {
  const { db, ranking } = setup();
  try {
    archiveResultMetadata(db, ranking, seal, 'version', 2000, false);
    const count = vi.spyOn(ranking, 'count');
    const page = vi.spyOn(ranking, 'page');
    expect(
      archiveResultMetadata(db, ranking, seal, 'version', 2000, true)
    ).toMatchObject({
      publicationVersion: 'version',
      eventStatus: 'cancelled',
      participantCount: 0,
      top100: [],
    });
    expect(count).not.toHaveBeenCalled();
    expect(page).not.toHaveBeenCalled();
  } finally {
    db.close();
  }
});
