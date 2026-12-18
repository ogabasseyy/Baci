import { QuizRoomError, type QuizRoomSealManifest } from './contracts';
import { requireConfiguredSecret } from './ticket';

export async function persistRoomArchiveReceipt({
  sealUrl,
  workerJwt,
  gatewayKey,
  eventId,
  roomId,
  manifest,
}: {
  sealUrl: string;
  workerJwt: string;
  gatewayKey?: string;
  eventId: string;
  roomId: string;
  manifest: QuizRoomSealManifest;
}) {
  if (!manifest.archive) return;
  const apiKey = requireConfiguredSecret(gatewayKey, 'SUPABASE_ANON_KEY');
  const response = await fetch(
    new URL('record_quiz_room_archive_v2', sealUrl),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${workerJwt}`,
        apikey: apiKey,
      },
      body: JSON.stringify({
        p_event_id: eventId,
        p_room_id: roomId,
        p_room_checksum_sha256: manifest.roomChecksumSha256,
        p_archive_key: manifest.archive.archiveKey,
        p_archive_sha256: manifest.archive.archiveSha256,
        p_attempt_count: manifest.attemptCount,
        p_seal_signature: manifest.archive.signature,
      }),
    }
  );
  if (!response.ok)
    throw new QuizRoomError(
      'QUIZ_ARCHIVE_PERSIST_FAILED',
      'Failed to persist room archive seal',
      502
    );
}
