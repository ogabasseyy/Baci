import type { QuizRoomSealManifest } from '../src/contracts';

export function buildManifest(
  eventId: string,
  roomId: string,
  persistedCloseAtMs: number,
  mode: QuizRoomSealManifest['sealMode'],
  eventStatus: QuizRoomSealManifest['eventStatus'] = 'completed'
): QuizRoomSealManifest {
  return {
    eventId,
    roomId,
    persistedCloseAtMs,
    sealMode: mode,
    eventStatus,
    attemptCount: 0,
    answerCount: 0,
    batchIds: [],
    batchCount: 0,
    roomChecksumSha256: 'c'.repeat(64),
  };
}
