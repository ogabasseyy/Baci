import type { QuizEventConfig } from './contracts';
import type { RoomStorageBackend } from './sqlite-adapter';

export interface ManifestAttemptReader {
  eventId: string;
  attemptId: string;
  userId: string;
  customerId: string;
}

export function readManifestAttemptPendingAt(
  storage: RoomStorageBackend,
  config: QuizEventConfig,
  reader: ManifestAttemptReader
): number | null {
  if (
    config.eventId !== reader.eventId ||
    config.mode !== 'live' ||
    config.admissionSettlementVersion !== 'v2_edge_manifest'
  )
    return null;
  const owned = storage.exec(
    "SELECT 1 FROM room_attempts WHERE attempt_id = ? AND user_id = ? AND customer_id = ? AND status IN ('started','submitted')",
    reader.attemptId,
    reader.userId,
    reader.customerId
  ).rows[0];
  return owned ? config.endsAtMs : null;
}
