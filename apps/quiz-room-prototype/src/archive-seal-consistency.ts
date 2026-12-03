import type { QuizRoomSealManifest } from './contracts';
import type { CoordinatorStateSnapshot } from './coordinator';
import type { RoomStorageBackend } from './sqlite-adapter';

export type ArchiveSealEvent = Pick<
  CoordinatorStateSnapshot,
  'eventId' | 'expectedRoomIds' | 'persistedCloseAtMs' | 'sealMode'
>;

export function loadArchiveSeals(
  db: RoomStorageBackend,
  event: ArchiveSealEvent,
  validateAll: boolean
) {
  function readSeal(room: string) {
    const entry = db.exec<{ manifest: string }>(
      'SELECT manifest FROM settlement_archive_seals WHERE room=?',
      room
    ).rows[0];
    if (!entry) throw new Error('Expected room archive missing');
    return JSON.parse(entry.manifest) as QuizRoomSealManifest;
  }
  const firstRoom = event.expectedRoomIds[0];
  if (!firstRoom) throw new Error('Expected room archive missing');
  const first = readSeal(firstRoom);
  const identity = first.archiveEvent;
  if (!identity) throw new Error('Missing archived event identity');
  const { merchantId, mode } = identity;

  function assertSeal(seal: QuizRoomSealManifest, roomId: string) {
    const expectedStatus =
      event.sealMode === 'cancelled' ? 'cancelled' : 'completed';
    if (
      !seal.archive ||
      event.persistedCloseAtMs === null ||
      event.sealMode === null ||
      seal.eventId !== event.eventId ||
      seal.roomId !== roomId ||
      seal.persistedCloseAtMs !== event.persistedCloseAtMs ||
      seal.sealMode !== event.sealMode ||
      seal.eventStatus !== expectedStatus ||
      seal.archiveEvent?.merchantId !== merchantId ||
      seal.archiveEvent?.mode !== mode
    ) {
      throw new Error('Room archive seal disagrees with the coordinator');
    }
  }

  function sealFor(roomId: string) {
    const seal = roomId === firstRoom ? first : readSeal(roomId);
    assertSeal(seal, roomId);
    return seal;
  }

  assertSeal(first, firstRoom);
  if (validateAll) {
    // Room receipts are immutable once recorded. Scan the pinned set before settlement.
    for (const roomId of event.expectedRoomIds.slice(1)) sealFor(roomId);
  }
  return { first, sealFor };
}
