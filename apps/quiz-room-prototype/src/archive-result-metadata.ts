import type { ArchiveRanking } from './archive-ranking';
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
  const cached = db.exec<{ metadata: string | null }>(
    'SELECT metadata FROM settlement_archive_metadata WHERE event=?',
    seal.eventId
  ).rows[0]?.metadata;
  if (cached) {
    const meta = JSON.parse(cached) as PublishedShardEventMetadata;
    return cancelled ? { ...meta, eventStatus: 'cancelled' } : meta;
  }
  if (!seal.archiveEvent) throw new Error('Missing archived event identity');
  const metadata: PublishedShardEventMetadata = {
    publicationVersion: version,
    eventId: seal.eventId,
    ...seal.archiveEvent,
    eventStatus: cancelled ? 'cancelled' : seal.eventStatus,
    publishedAtMs: seal.persistedCloseAtMs,
    endsAtMs,
    retentionExpiresAtMs: seal.persistedCloseAtMs + 7 * 24 * 3600 * 1000,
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
    'INSERT INTO settlement_archive_metadata(event,metadata) VALUES(?,?)',
    seal.eventId,
    JSON.stringify(metadata)
  );
  return metadata;
}
