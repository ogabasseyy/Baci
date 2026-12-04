import type { ArchiveAttempt } from './archive-ranking';
import type {
  QuizAttemptBundle,
  QuizEventConfig,
  QuizRoomSealManifest,
} from './contracts';
import type { QuizControlStateStore } from './control-state';
import { utf8ByteLength } from './crypto';
import {
  ARCHIVE_PAGE_SIZE,
  type ArchiveProgress,
  initialArchiveProgress,
} from './room-archive-types';
import type { RoomStorageBackend, SqlRow } from './sqlite-adapter';

export interface AttemptRow extends SqlRow {
  attempt_id: string;
  admission_id: string;
  customer_id: string;
  user_id: string;
  device_hash: string;
  leaderboard_username: string;
  attempt_number: number;
  rules_version: string;
  integrity_tier: string;
  app_version: string;
  platform: string;
  start_request_id: string;
  status: string;
  started_at_ms: number;
  submitted_at_ms: number | null;
  close_reason: string | null;
  score: number;
  current_position: number;
  current_issued_at_ms: number | null;
  questions_json: string;
  exported_batch_id: string | null;
}

export class RoomArchiveStore {
  constructor(
    private readonly storage: RoomStorageBackend,
    private readonly meta: {
      read<T>(key: string): T | null;
      write(key: string, value: unknown): void;
    },
    private readonly config: () => QuizEventConfig,
    private readonly bundle: (
      row: AttemptRow,
      config: QuizEventConfig
    ) => Promise<QuizAttemptBundle>
  ) {}

  commitSealManifest(
    manifest: QuizRoomSealManifest,
    control: QuizControlStateStore
  ): QuizRoomSealManifest {
    return this.storage.transactionSync(() => {
      const prior = this.meta.read<QuizRoomSealManifest>('seal_manifest');
      if (prior) return prior;
      if (manifest.archiveEvent) this.freezeFlags(manifest.eventId, control);
      this.meta.write('seal_manifest', manifest);
      return manifest;
    });
  }

  private freezeFlags(eventId: string, control: QuizControlStateStore) {
    this.storage.exec(
      'CREATE TABLE IF NOT EXISTS archive_flags(attempt_id TEXT PRIMARY KEY,blocked INTEGER NOT NULL,deleted INTEGER NOT NULL)'
    );
    const rows = this.storage.exec<{
      attempt_id: string;
      customer_id: string;
    }>('SELECT attempt_id,customer_id FROM room_attempts').rows;
    for (const row of rows)
      this.storage.exec(
        'INSERT OR REPLACE INTO archive_flags VALUES(?,?,?)',
        row.attempt_id,
        Number(
          control.isAttemptBlocked(eventId, row.attempt_id, row.customer_id) ||
            control.isAttemptDisqualified(row.attempt_id)
        ),
        Number(control.isCustomerDeleted(row.customer_id))
      );
  }
  async getSealedArchivePage(
    cursor: string
  ): Promise<(ArchiveAttempt & { bundle: QuizAttemptBundle })[] | null> {
    if (!this.meta.read<QuizRoomSealManifest>('seal_manifest')?.archiveEvent)
      return null;
    const config = this.config();
    const rows = this.storage.exec<
      AttemptRow & { blocked: number; deleted: number }
    >(
      `SELECT a.attempt_id,a.customer_id,a.admission_id,a.user_id,a.device_hash,a.leaderboard_username,
          a.attempt_number,a.rules_version,a.integrity_tier,a.app_version,a.platform,a.start_request_id,
          a.started_at_ms,a.submitted_at_ms,a.close_reason,a.score,a.status,f.blocked,f.deleted
       FROM room_attempts a JOIN archive_flags f USING(attempt_id) WHERE a.attempt_id>? ORDER BY a.attempt_id LIMIT ?`,
      cursor,
      ARCHIVE_PAGE_SIZE
    ).rows;
    const result = [];
    let pageBytes = 0;
    for (const row of rows) {
      const archived = {
        attemptId: row.attempt_id,
        customerId: row.customer_id,
        userId: row.user_id,
        merchantId: config.merchantId,
        leaderboardUsername: row.leaderboard_username,
        status: row.status,
        score: row.score,
        elapsedMs:
          (row.submitted_at_ms ?? row.started_at_ms) - row.started_at_ms,
        submittedAtMs: row.submitted_at_ms,
        totalQuestions: config.questionCount,
        blocked: !!row.blocked,
        deleted: !!row.deleted,
        bundle: await this.bundle(row, config),
      };
      const bytes = utf8ByteLength(JSON.stringify(archived)) + 1;
      if (result.length && pageBytes + bytes > 1024 * 1024) break;
      result.push(archived);
      pageBytes += bytes;
    }
    return result;
  }

  getArchiveProgress(): ArchiveProgress {
    return (
      this.meta.read<ArchiveProgress>('archive_progress') ??
      initialArchiveProgress
    );
  }
  recordArchiveProgress(progress: ArchiveProgress) {
    if (progress.parts > this.getArchiveProgress().parts)
      this.meta.write('archive_progress', progress);
  }

  recordArchiveReceipt(
    receipt: NonNullable<QuizRoomSealManifest['archive']>
  ): void {
    const seal = this.meta.read<QuizRoomSealManifest>('seal_manifest');
    if (!seal?.archiveEvent) throw new Error('Missing v2 seal');
    this.meta.write('seal_manifest', { ...seal, archive: receipt });
  }
}
