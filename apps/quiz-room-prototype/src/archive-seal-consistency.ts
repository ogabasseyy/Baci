import type { QuizRoomSealManifest } from './contracts';
import type { CoordinatorStateSnapshot } from './coordinator';
import type { RoomStorageBackend } from './sqlite-adapter';

export type ArchiveSealEvent = Pick<
  CoordinatorStateSnapshot,
  'eventId' | 'expectedRoomIds' | 'persistedCloseAtMs' | 'sealMode'
>;

export async function loadArchiveSeals(
  db: RoomStorageBackend,
  event: ArchiveSealEvent,
  validateAll: boolean,
  rpc: (name: string, body: Record<string, unknown>) => Promise<unknown>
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
  let activatedPublicationVersion: string | undefined;
  if (validateAll) {
    // Every room must agree with the same identity before checking the origin.
    for (const roomId of event.expectedRoomIds.slice(1)) sealFor(roomId);

    const origin = await rpc('get_quiz_edge_reconciliation_status_v2', {
      p_event_id: event.eventId,
    });
    if (
      !origin ||
      typeof origin !== 'object' ||
      !('archiveMerchantId' in origin) ||
      origin.archiveMerchantId !== merchantId ||
      !('archiveMode' in origin) ||
      origin.archiveMode !== mode
    )
      throw new Error('Room archive identity disagrees with the origin event');
    if (
      'readyForPublication' in origin &&
      origin.readyForPublication === true &&
      'archivePublicationVersion' in origin &&
      typeof origin.archivePublicationVersion === 'string'
    )
      activatedPublicationVersion = origin.archivePublicationVersion;
  }
  return { first, sealFor, activatedPublicationVersion };
}
