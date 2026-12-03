import type { ArchiveAttempt } from './archive-ranking';
import type { QuizRoomSealManifest } from './contracts';
import { hmacSha256Base64Url, sha256Hex, utf8ByteLength } from './crypto';

type Seal = Pick<
  QuizRoomSealManifest,
  'eventId' | 'roomId' | 'attemptCount' | 'roomChecksumSha256'
>;
interface ArchiveBucket {
  get(key: string): Promise<Pick<R2ObjectBody, 'size' | 'text'> | null>;
  put(key: string, value: string, options: R2PutOptions): Promise<unknown>;
}
export const ARCHIVE_PAGE_SIZE = 32;
// Room pages target 1 MiB of row data. Allow headroom for the chain header
// and single-row pages, then apply the same limit to writes and R2 reads.
const MAX_ARCHIVE_OBJECT_BYTES = 2 * 1024 * 1024;
export interface ArchiveReceipt {
  archiveKey: string;
  archiveSha256: string;
  signature: string;
}
export interface ArchiveProgress {
  parts: number;
  count: number;
  cursor: string;
  lastHash: string | null;
}
export const initialArchiveProgress: ArchiveProgress = {
  parts: 0,
  count: 0,
  cursor: '',
  lastHash: null,
};

export function archiveSignaturePayload(
  seal: Seal,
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
export function isArchiveRoomId(roomId: string): boolean {
  return roomId.length > 0 && !/[^A-Za-z0-9._~:-]/.test(roomId);
}

export function isArchiveEventId(eventId: string): boolean {
  return eventId.length > 0 && !/[^A-Za-z0-9._~-]/.test(eventId);
}

function archiveKey(seal: Seal) {
  if (!isArchiveEventId(seal.eventId) || !isArchiveRoomId(seal.roomId))
    throw new Error('Invalid room archive key');
  // Use the same encoder as the Postgres archive receipt RPC.
  return `quiz-archive/v2/${seal.eventId}/${seal.roomId.replaceAll(':', '%3A')}.ndjson`;
}
export function archivePartKey(key: string, part: number) {
  return `${key}.parts/${part}.ndjson`;
}
function assertArchiveObjectSize(bytes: number) {
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 0 ||
    bytes > MAX_ARCHIVE_OBJECT_BYTES
  )
    throw new Error('Room archive object exceeds size limit');
}

export async function readArchiveObject(
  bucket: Pick<ArchiveBucket, 'get'>,
  key: string
) {
  const stored = await bucket.get(key);
  if (!stored) throw new Error('Missing sealed archive');
  assertArchiveObjectSize(stored.size);
  return stored.text();
}

async function writeVerified(bucket: ArchiveBucket, key: string, body: string) {
  assertArchiveObjectSize(utf8ByteLength(body));
  const checksum = await sha256Hex(body);
  await bucket.put(key, body, {
    onlyIf: { etagDoesNotMatch: '*' },
    sha256: checksum,
  });
  // A failed conditional put returns null when an earlier write already won.
  // Verify that same immutable object as part of the retry.
  if ((await sha256Hex(await readArchiveObject(bucket, key))) !== checksum)
    throw new Error('Room archive checksum mismatch');
  return checksum;
}
export async function writeArchivePart(
  bucket: ArchiveBucket,
  seal: Seal,
  progress: ArchiveProgress,
  rows: readonly ArchiveAttempt[]
): Promise<ArchiveProgress> {
  if (!rows.length || rows.length > ARCHIVE_PAGE_SIZE)
    throw new Error('Invalid archive page');
  const part = progress.parts + 1;
  const body = [
    JSON.stringify({ previous: progress.lastHash }),
    ...rows.map((r) => JSON.stringify(r)),
    '',
  ].join('\n');
  const lastHash = await writeVerified(
    bucket,
    archivePartKey(archiveKey(seal), part),
    body
  );
  return {
    parts: part,
    count: progress.count + rows.length,
    cursor: rows[rows.length - 1]?.attemptId ?? progress.cursor,
    lastHash,
  };
}
export async function finishRoomArchive(
  bucket: ArchiveBucket,
  secret: string,
  seal: Seal,
  progress: ArchiveProgress
): Promise<ArchiveReceipt> {
  if (!secret || progress.count !== seal.attemptCount)
    throw new Error('Room archive seal mismatch');
  const key = archiveKey(seal);
  const body = progress.count
    ? `${JSON.stringify({ parts: progress.parts, count: progress.count, lastHash: progress.lastHash })}\n`
    : '';
  const archiveSha256 = await writeVerified(bucket, key, body);
  return {
    archiveKey: key,
    archiveSha256,
    signature: await hmacSha256Base64Url(
      archiveSignaturePayload(seal, key, archiveSha256),
      secret
    ),
  };
}
