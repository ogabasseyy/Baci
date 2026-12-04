import type { ArchiveSeal } from './room-archive-types';

export function archiveSignaturePayload(
  seal: ArchiveSeal,
  key: string,
  checksum: string
) {
  return JSON.stringify([
    seal.eventId,
    seal.roomId,
    seal.attemptCount,
    seal.roomChecksumSha256,
    key,
    checksum,
  ]);
}
