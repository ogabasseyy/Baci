import type { ArchiveAttempt } from './archive-ranking';
import { QuizRoomError, type QuizRoomSealManifest } from './contracts';
import type { RoomArchivePending } from './coordinator';
import { finishRoomArchive } from './finish-room-archive';
import type { ArchiveProgress, ArchiveReceipt } from './room-archive-types';
import { writeArchivePart } from './write-archive-part';

interface ArchiveCheckpointStore {
  getArchiveProgress(): ArchiveProgress;
  getSealedArchivePage(
    cursor: string
  ): Promise<readonly ArchiveAttempt[] | null>;
  recordArchiveProgress(progress: ArchiveProgress): void;
  recordArchiveReceipt(receipt: ArchiveReceipt): void;
}

export async function archiveRoomSealCheckpoint(
  manifest: QuizRoomSealManifest,
  store: ArchiveCheckpointStore,
  bucket: Parameters<typeof writeArchivePart>[0] | undefined,
  secret: string | undefined
): Promise<
  | { status: 200; body: QuizRoomSealManifest }
  | { status: 202; body: RoomArchivePending }
> {
  if (manifest.archive || !manifest.archiveEvent)
    return { status: 200, body: manifest };
  if (!bucket || !secret)
    throw new QuizRoomError(
      'QUIZ_ARCHIVE_UNAVAILABLE',
      'Room archive unavailable',
      503
    );

  let progress = store.getArchiveProgress();
  for (let i = 0; i < 8 && progress.count < manifest.attemptCount; i++) {
    const rows = await store.getSealedArchivePage(progress.cursor);
    if (!rows?.length) throw new Error('Sealed archive page missing');
    progress = await writeArchivePart(bucket, manifest, progress, rows);
    store.recordArchiveProgress(progress);
  }
  if (progress.count < manifest.attemptCount)
    return {
      status: 202,
      body: {
        archiveInProgress: true,
        archivedAttemptCount: progress.count,
        attemptCount: manifest.attemptCount,
      },
    };
  const archive = await finishRoomArchive(bucket, secret, manifest, progress);
  store.recordArchiveReceipt(archive);
  return { status: 200, body: { ...manifest, archive } };
}
