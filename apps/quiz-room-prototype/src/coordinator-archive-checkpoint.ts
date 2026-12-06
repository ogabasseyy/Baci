import type { RoomStorageBackend } from './sqlite-adapter';

export interface RoomArchivePending {
  archiveInProgress: true;
  archivedAttemptCount: number;
  attemptCount: number;
}

export function persistArchiveCheckpoint(
  storage: RoomStorageBackend,
  eventId: string,
  room: { room_id: string; manifest_json: string | null; attempts: number },
  manifest: RoomArchivePending
): void {
  const before = room.manifest_json
    ? (JSON.parse(room.manifest_json) as RoomArchivePending)
    : null;
  if (
    manifest.archiveInProgress !== true ||
    !Number.isSafeInteger(manifest.archivedAttemptCount) ||
    !Number.isSafeInteger(manifest.attemptCount) ||
    manifest.archivedAttemptCount <= (before?.archivedAttemptCount ?? 0) ||
    manifest.archivedAttemptCount >= manifest.attemptCount ||
    (before && before.attemptCount !== manifest.attemptCount)
  )
    throw new Error('Room archive checkpoint made no valid progress');
  storage.exec(
    `UPDATE coordinator_room_seals SET status='archiving',manifest_json=?,last_error=NULL,attempts=attempts+1
     WHERE event_id=? AND room_id=? AND attempts=? AND status<>'sealed'`,
    JSON.stringify(manifest),
    eventId,
    room.room_id,
    room.attempts
  );
}
