import { isArchiveEventId } from './is-archive-event-id';
import { isArchiveRoomId } from './is-archive-room-id';
import type { ArchiveSeal } from './room-archive-types';

export function archiveKey(seal: ArchiveSeal) {
  if (!isArchiveEventId(seal.eventId) || !isArchiveRoomId(seal.roomId))
    throw new Error('Invalid room archive key');
  // Use the same encoder as the Postgres archive receipt RPC.
  return `quiz-archive/v2/${seal.eventId}/${seal.roomId.replaceAll(':', '%3A')}.ndjson`;
}
