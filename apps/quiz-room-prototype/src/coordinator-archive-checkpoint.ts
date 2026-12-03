import type { RoomStorageBackend } from './sqlite-adapter';

export interface RoomArchivePending {
  archiveInProgress: true;
  archivedAttemptCount: number;
  attemptCount: number;
}

export function selectRoomsForSeal<Room extends { status: string }>(
  pendingRows: readonly Room[],
  limit = pendingRows.length
): Room[] {
  const retryRoom = pendingRows.find((r) => r.status === 'retry');
  if (!retryRoom || limit < 2) return pendingRows.slice(0, limit);

  const archivingRoom = pendingRows.find((r) => r.status === 'archiving');
  if (archivingRoom) {
    // Give both queues a slot before filling the rest in attempt order.
    return [
      archivingRoom,
      retryRoom,
      ...pendingRows.filter(
        (room) => room !== archivingRoom && room !== retryRoom
      ),
    ].slice(0, limit);
  }

  const pending = pendingRows.filter((r) => r.status !== 'retry');
  if (!pending.length) return pendingRows.slice(0, limit);
  return [...pending.slice(0, limit - 1), retryRoom];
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
