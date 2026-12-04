import type { QuizEventConfig } from './contracts';
import type { ManifestAttemptReader } from './room-manifest-recovery';
import type { RoomStorageBackend } from './sqlite-adapter';

export function ownsManifestAttempt(
  storage: RoomStorageBackend,
  reader: ManifestAttemptReader
): boolean {
  const initialized = storage.exec(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'room_meta'"
  ).rows[0];
  if (!initialized) return false;

  const metadata = storage.exec<{ value_json: string }>(
    "SELECT value_json FROM room_meta WHERE key = 'config'"
  ).rows[0];
  if (!metadata) return false;
  const config = JSON.parse(metadata.value_json) as QuizEventConfig;
  if (
    config.eventId !== reader.eventId ||
    config.mode !== 'live' ||
    config.admissionSettlementVersion !== 'v2_edge_manifest'
  ) {
    return false;
  }

  return Boolean(
    storage.exec(
      'SELECT 1 FROM room_attempts WHERE attempt_id = ? AND user_id = ? AND customer_id = ?',
      reader.attemptId,
      reader.userId,
      reader.customerId
    ).rows[0]
  );
}
