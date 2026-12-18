import { archiveKey } from './archive-key';
import { archivePartKey } from './archive-part-key';
import type { ArchiveAttempt } from './archive-ranking';
import {
  ARCHIVE_PAGE_SIZE,
  type ArchiveBucket,
  type ArchiveProgress,
  type ArchiveSeal,
} from './room-archive-types';
import { writeArchiveObject } from './write-archive-object';

export async function writeArchivePart(
  bucket: ArchiveBucket,
  seal: ArchiveSeal,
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
  const lastHash = await writeArchiveObject(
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
