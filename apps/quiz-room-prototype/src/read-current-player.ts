import type { ShardResultRow } from './result-shard';
import type { RoomStorageBackend } from './sqlite-adapter';

export type CurrentPlayerLookup = [
  eventId: string,
  userId: string,
  publicationVersion: string | undefined,
  isEligible?: (row: ShardResultRow) => boolean,
];

export function readCurrentPlayer(
  storage: RoomStorageBackend,
  ...[eventId, userId, publicationVersion, isEligible]: CurrentPlayerLookup
): ShardResultRow | undefined {
  const { rows } = storage.exec<ShardResultRow>(
    `SELECT * FROM shard_results WHERE event_id = ? AND user_id = ? AND publication_version IS ? ORDER BY rank ASC ${isEligible ? '' : 'LIMIT 1'}`,
    eventId,
    userId,
    publicationVersion ?? null
  );
  return isEligible ? rows.find(isEligible) : rows[0];
}
