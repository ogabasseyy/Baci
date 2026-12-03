import { z } from 'zod';
import type { ArchiveAttempt } from './archive-ranking';
import type { QuizAttemptStatus, QuizRoomSealManifest } from './contracts';
import { sha256Hex, verifyHmacSha256Base64Url } from './crypto';
import {
  ARCHIVE_PAGE_SIZE,
  archivePartKey,
  archiveSignaturePayload,
} from './room-archive';

const archiveAttemptSchema = z
  .object({
    attemptId: z.string().min(1),
    customerId: z.string().min(1),
    userId: z.string().min(1),
    merchantId: z.string().min(1),
    leaderboardUsername: z.string(),
    status: z.enum([
      'started',
      'submitted',
      'scored',
      'disqualified',
      'expired',
      'test_reset',
      'tester_revoked',
      'event_cancelled',
    ] satisfies readonly QuizAttemptStatus[]),
    score: z.int().nonnegative(),
    elapsedMs: z.int().nonnegative(),
    submittedAtMs: z.int().nonnegative().max(8_640_000_000_000_000).nullable(),
    blocked: z.boolean(),
    deleted: z.boolean(),
    totalQuestions: z.int().positive(),
  })
  .refine((row) => row.score <= row.totalQuestions);

function parseArchiveAttempt(line: string): ArchiveAttempt {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new Error('Invalid archive part');
  }
  // Only the declared ranking fields are projected. The stored bundle remains
  // in R2 and never enters the settlement SQLite rows.
  const result = archiveAttemptSchema.safeParse(parsed);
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
    const header = JSON.parse(body) as {
      parts: number;
      count: number;
      lastHash: string;
    };
    if (
      header.count !== seal.attemptCount ||
      !Number.isSafeInteger(header.parts) ||
      header.parts < 1 ||
      !/^[0-9a-f]{64}$/.test(header.lastHash)
    )
      throw new Error('Invalid archive root');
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
  const { previous } = JSON.parse(header) as { previous: string | null };
  const remaining = part.remaining - lines.length;
  if (
    part.number === 1
      ? remaining !== 0 || previous !== null
      : remaining <= 0 ||
        typeof previous !== 'string' ||
        !/^[0-9a-f]{64}$/.test(previous)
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
