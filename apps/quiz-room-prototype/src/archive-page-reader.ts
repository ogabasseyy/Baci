import { archivePartKey } from './archive-part-key';
import type { ArchiveAttempt } from './archive-ranking';
import { archiveSignaturePayload } from './archive-signature-payload';
import type { QuizRoomSealManifest } from './contracts';
import { sha256Hex, verifyHmacSha256Base64Url } from './crypto';
import { ARCHIVE_PAGE_SIZE } from './room-archive-types';

import { archiveAttemptSchema } from './schemas/archive-attempt';
import { archivePartHeaderSchema } from './schemas/archive-part-header';
import { archiveRootSchema } from './schemas/archive-root';

function parseArchiveJson(body: string, errorMessage: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(errorMessage);
  }
}

function parseArchiveAttempt(line: string): ArchiveAttempt {
  // Only the declared ranking fields are projected. The stored bundle remains
  // in R2 and never enters the settlement SQLite rows.
  const result = archiveAttemptSchema.safeParse(
    parseArchiveJson(line, 'Invalid archive part')
  );
  if (!result.success) throw new Error('Invalid archive part');
  return result.data;
}

export interface ArchiveCursor {
  number: number;
  hash: string;
  remaining: number;
}
export async function verifySignedRoomSeal(
  seal: QuizRoomSealManifest,
  eventId: string,
  room: string,
  secret: string
) {
  const receipt = seal.archive;
  if (
    !receipt ||
    seal.eventId !== eventId ||
    seal.roomId !== room ||
    !(await verifyHmacSha256Base64Url(
      archiveSignaturePayload(seal, receipt.archiveKey, receipt.archiveSha256),
      receipt.signature,
      secret
    ))
  )
    throw new Error('Invalid signed room seal');
  return receipt;
}

export async function readArchivePage(
  seal: QuizRoomSealManifest,
  eventId: string,
  room: string,
  cursor: ArchiveCursor | undefined,
  deps: { read(key: string): Promise<string>; secret: string }
): Promise<{ rows: ArchiveAttempt[]; next?: ArchiveCursor }> {
  const receipt = await verifySignedRoomSeal(seal, eventId, room, deps.secret);
  let part = cursor;
  if (!part) {
    const body = await deps.read(receipt.archiveKey);
    if ((await sha256Hex(body)) !== receipt.archiveSha256)
      throw new Error('Room archive checksum mismatch');
    if (seal.attemptCount === 0 && body === '') {
      return { rows: [], next: undefined };
    }
    const root = archiveRootSchema.safeParse(
      parseArchiveJson(body, 'Invalid archive root')
    );
    if (!root.success || root.data.count !== seal.attemptCount)
      throw new Error('Invalid archive root');
    const header = root.data;
    part = {
      number: header.parts,
      hash: header.lastHash,
      remaining: header.count,
    };
  }
  const body = await deps.read(archivePartKey(receipt.archiveKey, part.number));
  if ((await sha256Hex(body)) !== part.hash)
    throw new Error('Room archive part checksum mismatch');
  const [header, ...lines] = body.trimEnd().split('\n');
  if (!header || !lines.length || lines.length > ARCHIVE_PAGE_SIZE)
    throw new Error('Invalid archive part');
  const decoded = archivePartHeaderSchema.safeParse(
    parseArchiveJson(header, 'Invalid archive part')
  );
  if (!decoded.success) throw new Error('Invalid archive part');
  const { previous } = decoded.data;
  const remaining = part.remaining - lines.length;
  if (
    part.number === 1
      ? remaining !== 0 || previous !== null
      : remaining <= 0 || previous === null
  )
    throw new Error('Archive chain mismatch');
  const rows = lines.map(parseArchiveAttempt);
  return {
    rows,
    next: previous
      ? { number: part.number - 1, hash: previous, remaining }
      : undefined,
  };
}
