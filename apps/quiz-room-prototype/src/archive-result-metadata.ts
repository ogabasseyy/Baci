import type { ArchiveRanking, RankedAttempt } from './archive-ranking';
import type { QuizRoomSealManifest } from './contracts';
import type { PublishedShardEventMetadata } from './result-shard';
import type { RoomStorageBackend } from './sqlite-adapter';

export function archiveResultMetadata(
  db: RoomStorageBackend,
  ranking: ArchiveRanking,
  seal: QuizRoomSealManifest,
  version: string,
  endsAtMs: number,
  cancelled: boolean
): PublishedShardEventMetadata {
  if (!seal.archiveEvent) throw new Error('Missing archived event identity');
  const identity = {
    publicationVersion: version,
    eventId: seal.eventId,
    ...seal.archiveEvent,
    publishedAtMs: seal.persistedCloseAtMs,
    endsAtMs,
    retentionExpiresAtMs: seal.persistedCloseAtMs + 7 * 24 * 3600 * 1000,
  };
  if (cancelled || seal.eventStatus === 'cancelled') {
    return {
      ...identity,
      eventStatus: 'cancelled',
      participantCount: 0,
      top100: [],
    };
  }
  const cached = db.exec<{ metadata: string }>(
    'SELECT metadata FROM settlement_archive_metadata WHERE event=?',
    seal.eventId
  ).rows[0];
  if (cached) {
    const meta = JSON.parse(cached.metadata) as PublishedShardEventMetadata;
    if (meta.publicationVersion === version) return meta;
  }
  const metadata: PublishedShardEventMetadata = {
    ...identity,
    eventStatus: seal.eventStatus,
    participantCount: ranking.count(),
    top100: ranking
      .page(0, 100)
      .map(
        ({
          attemptId,
          customerId,
          userId,
          leaderboardUsername,
          rank,
          score,
          status,
          submittedAtMs,
          elapsedMs,
        }) => ({
          attemptId,
          customerId,
          userId,
          leaderboardUsername,
          rank,
          score,
          status,
          submittedAtMs,
          totalTimeSeconds: elapsedMs / 1000,
        })
      ),
  };
  db.exec(
    'INSERT INTO settlement_archive_metadata(event,metadata) VALUES(?,?) ON CONFLICT(event) DO UPDATE SET metadata=excluded.metadata',
    seal.eventId,
    JSON.stringify(metadata)
  );
  return metadata;
}

export function archiveResultRecords(
  page: RankedAttempt[],
  eventId: string,
  awards: string[],
  meta: PublishedShardEventMetadata
) {
  return page.map((r) => ({
    eventId,
    merchantId: r.merchantId,
    customerId: r.customerId,
    userId: r.userId,
    attemptId: r.attemptId,
    leaderboardUsername: r.leaderboardUsername,
    rank: r.rank,
    score: r.score,
    totalQuestions: r.totalQuestions,
    attemptStatus: r.status as 'submitted' | 'scored',
    submittedAtMs: r.submittedAtMs,
    totalTimeSeconds: r.elapsedMs / 1000,
    hasAward: awards.includes(r.attemptId),
    retentionExpiresAtMs: meta.retentionExpiresAtMs,
  }));
}
