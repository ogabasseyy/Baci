import { archiveKey } from './archive-key';
import { archiveSignaturePayload } from './archive-signature-payload';
import { hmacSha256Base64Url } from './crypto';
import type {
  ArchiveBucket,
  ArchiveProgress,
  ArchiveReceipt,
  ArchiveSeal,
} from './room-archive-types';
import { writeArchiveObject } from './write-archive-object';

export async function finishRoomArchive(
  bucket: ArchiveBucket,
  secret: string,
  seal: ArchiveSeal,
  progress: ArchiveProgress
): Promise<ArchiveReceipt> {
  if (!secret || progress.count !== seal.attemptCount)
    throw new Error('Room archive seal mismatch');
  const key = archiveKey(seal);
  const body = progress.count
    ? `${JSON.stringify({ parts: progress.parts, count: progress.count, lastHash: progress.lastHash })}\n`
    : '';
  const archiveSha256 = await writeArchiveObject(bucket, key, body);
  return {
    archiveKey: key,
    archiveSha256,
    signature: await hmacSha256Base64Url(
      archiveSignaturePayload(seal, key, archiveSha256),
      secret
    ),
  };
}
