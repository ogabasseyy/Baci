import { afterEach, expect, it, vi } from 'vitest';
import type { QuizRoomSealManifest } from './contracts';
import { persistRoomArchiveReceipt } from './persist-room-archive-receipt';

const manifest: QuizRoomSealManifest = {
  eventId: 'event',
  roomId: 'event:room-0000',
  persistedCloseAtMs: 2000,
  eventStatus: 'completed',
  sealMode: 'scheduled_ends_at',
  attemptCount: 1,
  answerCount: 0,
  batchCount: 0,
  batchIds: [],
  roomChecksumSha256: 'a'.repeat(64),
};
const receipt = {
  archiveKey: 'archive-key',
  archiveSha256: 'b'.repeat(64),
  signature: 'signature',
};
const params = {
  sealUrl: 'https://origin.test/rest/v1/rpc/record_quiz_edge_room_seal_v2',
  workerJwt: 'jwt',
  gatewayKey: 'gateway',
  eventId: manifest.eventId,
  roomId: manifest.roomId,
};

afterEach(() => vi.unstubAllGlobals());

it('persists the signed archive receipt with distinct role and gateway credentials', async () => {
  const request = vi.fn(async () => new Response());
  vi.stubGlobal('fetch', request);
  await persistRoomArchiveReceipt({
    ...params,
    manifest: { ...manifest, archive: receipt },
  });
  expect(request).toHaveBeenCalledExactlyOnceWith(
    new URL('https://origin.test/rest/v1/rpc/record_quiz_room_archive_v2'),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer jwt',
        apikey: 'gateway',
      },
      body: JSON.stringify({
        p_event_id: manifest.eventId,
        p_room_id: manifest.roomId,
        p_room_checksum_sha256: manifest.roomChecksumSha256,
        p_archive_key: receipt.archiveKey,
        p_archive_sha256: receipt.archiveSha256,
        p_attempt_count: manifest.attemptCount,
        p_seal_signature: receipt.signature,
      }),
    }
  );
});

it('skips legacy seals and rejects a signed seal without its gateway key', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  await persistRoomArchiveReceipt({
    ...params,
    gatewayKey: undefined,
    manifest,
  });
  await expect(
    persistRoomArchiveReceipt({
      ...params,
      gatewayKey: undefined,
      manifest: { ...manifest, archive: receipt },
    })
  ).rejects.toThrow('SUPABASE_ANON_KEY');
  expect(request).not.toHaveBeenCalled();
});
