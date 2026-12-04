import { type QuizPrivateResultRecord, QuizRoomError } from './contracts';
import type {
  PublishedShardEventMetadata,
  ShardEventRow,
  ShardResultRow,
} from './result-shard';
import type { RoomStorageBackend } from './sqlite-adapter';

interface EventRetentionMeta {
  retentionExpiresAtMs: number;
}

export class ResultShardPersistence {
  private schemaInitialized = false;

  constructor(private readonly storage: RoomStorageBackend) {}

  ensureSchemaSync(): void {
    if (this.schemaInitialized) return;
    this.storage.exec(`
      CREATE TABLE IF NOT EXISTS shard_published_events (
        event_id TEXT PRIMARY KEY,
        metadata_json TEXT NOT NULL
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS shard_results (
        event_id TEXT NOT NULL,
        attempt_id TEXT NOT NULL,
        merchant_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        leaderboard_username TEXT NOT NULL,
        rank INTEGER NOT NULL,
        score INTEGER NOT NULL,
        total_questions INTEGER NOT NULL,
        attempt_status TEXT NOT NULL,
        submitted_at_ms INTEGER NOT NULL,
        total_time_seconds REAL NOT NULL,
        has_award INTEGER NOT NULL DEFAULT 0,
        publication_version TEXT,
        retention_expires_at_ms INTEGER NOT NULL,
        PRIMARY KEY (event_id, attempt_id)
      ) WITHOUT ROWID;

      CREATE INDEX IF NOT EXISTS idx_shard_results_user
        ON shard_results(event_id, user_id);

      CREATE INDEX IF NOT EXISTS idx_shard_results_attempt
        ON shard_results(attempt_id);
    `);
    const columns = this.storage.exec<{ name: string }>(
      "SELECT name FROM pragma_table_info('shard_results')"
    ).rows;
    if (!columns.some((c) => c.name === 'publication_version'))
      this.storage.exec(
        'ALTER TABLE shard_results ADD COLUMN publication_version TEXT'
      );
    this.ensureProgressSchemaSync();
    this.schemaInitialized = true;
  }

  getStoredPublicationVersion(eventId: string) {
    this.ensureSchemaSync();
    const sql =
      "SELECT json_extract(metadata_json,'$.publicationVersion') AS version FROM shard_published_events WHERE event_id=?";
    return this.storage.exec<{ version: string | null }>(sql, eventId).rows[0]
      ?.version;
  }

  materializeResultsBatch(
    eventMeta: PublishedShardEventMetadata,
    records: readonly QuizPrivateResultRecord[],
    options: { publishMetadata?: boolean } = {}
  ): void {
    const publishMetadata = options.publishMetadata ?? true;
    this.storage.transactionSync(() => {
      const prior = this.getStoredPublicationVersion(eventMeta.eventId);
      if (prior && prior !== eventMeta.publicationVersion)
        throw new QuizRoomError(
          'QUIZ_PUBLICATION_VERSION_CONFLICT',
          'Result publication version conflict',
          409
        );
      if (publishMetadata) {
        this.storage.exec(
          `INSERT INTO shard_published_events (event_id, metadata_json)
           VALUES (?, ?)
           ON CONFLICT(event_id) DO UPDATE SET metadata_json = excluded.metadata_json`,
          eventMeta.eventId,
          JSON.stringify(eventMeta)
        );
      }

      for (const r of records) {
        this.storage.exec(
          `INSERT INTO shard_results (
            event_id, attempt_id, merchant_id, user_id, customer_id,
            leaderboard_username, rank, score, total_questions, attempt_status,
            submitted_at_ms, total_time_seconds, has_award, retention_expires_at_ms, publication_version
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(event_id, attempt_id) DO UPDATE SET
            publication_version = excluded.publication_version,
            leaderboard_username = CASE WHEN excluded.publication_version IS NOT NULL
              THEN excluded.leaderboard_username ELSE shard_results.leaderboard_username END,
            rank = excluded.rank,
            score = excluded.score,
            attempt_status = excluded.attempt_status,
            has_award = excluded.has_award,
            retention_expires_at_ms = excluded.retention_expires_at_ms`,
          r.eventId,
          r.attemptId,
          r.merchantId,
          r.userId,
          r.customerId,
          r.leaderboardUsername.trim(),
          r.rank,
          r.score,
          r.totalQuestions,
          r.attemptStatus,
          r.submittedAtMs,
          r.totalTimeSeconds,
          r.hasAward ? 1 : 0,
          r.retentionExpiresAtMs,
          eventMeta.publicationVersion ?? null
        );
      }
    });
  }

  getCurrentPlayer(
    eventId: string,
    userId: string,
    publicationVersion: string | undefined,
    isEligible?: (row: ShardResultRow) => boolean
  ): ShardResultRow | undefined {
    const { rows } = this.storage.exec<ShardResultRow>(
      `SELECT * FROM shard_results WHERE event_id = ? AND user_id = ? AND publication_version IS ? ORDER BY rank ASC ${isEligible ? '' : 'LIMIT 1'}`,
      eventId,
      userId,
      publicationVersion ?? null
    );
    return isEligible ? rows.find(isEligible) : rows[0];
  }

  deleteAll(): void {
    this.storage.deleteAll();
    this.schemaInitialized = false;
  }

  ensureProgressSchemaSync(): void {
    this.storage.exec(`
      CREATE TABLE IF NOT EXISTS shard_materialization_complete (
        event_id TEXT PRIMARY KEY,
        completed_at_ms INTEGER NOT NULL
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS shard_materialization_progress (
        event_id TEXT PRIMARY KEY,
        next_offset INTEGER NOT NULL,
        completed INTEGER NOT NULL DEFAULT 0,
        updated_at_ms INTEGER NOT NULL
      ) WITHOUT ROWID;
    `);
  }

  recordMaterializationProgress(
    eventId: string,
    nextOffset: number,
    completed: boolean,
    updatedAtMs = Date.now()
  ): void {
    this.ensureProgressSchemaSync();
    this.storage.exec(
      `INSERT INTO shard_materialization_progress (event_id, next_offset, completed, updated_at_ms)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(event_id) DO UPDATE SET
         next_offset = CASE
           WHEN excluded.next_offset > shard_materialization_progress.next_offset
             THEN excluded.next_offset
           ELSE shard_materialization_progress.next_offset
         END,
         completed = CASE
           WHEN shard_materialization_progress.completed = 1 OR excluded.completed = 1 THEN 1
           ELSE 0
         END,
         updated_at_ms = excluded.updated_at_ms`,
      eventId,
      Math.max(0, Math.trunc(nextOffset)),
      completed ? 1 : 0,
      updatedAtMs
    );
    if (completed) {
      this.markEventMaterialized(eventId, updatedAtMs);
    }
  }

  markEventMaterialized(eventId: string, completedAtMs = Date.now()): void {
    this.ensureProgressSchemaSync();
    this.storage.exec(
      `INSERT INTO shard_materialization_complete (event_id, completed_at_ms)
       VALUES (?, ?)
       ON CONFLICT(event_id) DO UPDATE SET completed_at_ms = excluded.completed_at_ms`,
      eventId,
      completedAtMs
    );
  }

  isEventMaterialized(eventId: string): {
    materialized: boolean;
    nextOffset: number;
    publishedAtMs: number | null;
  } {
    this.ensureProgressSchemaSync();
    const progress = this.storage.exec<{
      next_offset: number;
      completed: number;
      updated_at_ms: number;
    }>(
      'SELECT next_offset, completed, updated_at_ms FROM shard_materialization_progress WHERE event_id = ?',
      eventId
    ).rows[0];
    if (progress) {
      return {
        materialized: progress.completed === 1,
        nextOffset: progress.next_offset,
        publishedAtMs: progress.completed === 1 ? progress.updated_at_ms : null,
      };
    }
    const row = this.storage.exec<{ completed_at_ms: number }>(
      'SELECT completed_at_ms FROM shard_materialization_complete WHERE event_id = ?',
      eventId
    ).rows[0];
    if (!row) {
      return { materialized: false, nextOffset: 0, publishedAtMs: null };
    }
    return {
      materialized: true,
      nextOffset: 0,
      publishedAtMs:
        typeof row.completed_at_ms === 'number' ? row.completed_at_ms : null,
    };
  }

  purgeEventData(eventId: string): void {
    this.ensureProgressSchemaSync();
    this.storage.exec(
      `DELETE FROM shard_published_events WHERE event_id = ?`,
      eventId
    );
    this.storage.exec(`DELETE FROM shard_results WHERE event_id = ?`, eventId);
    this.storage.exec(
      `DELETE FROM shard_materialization_progress WHERE event_id = ?`,
      eventId
    );
    this.storage.exec(
      `DELETE FROM shard_materialization_complete WHERE event_id = ?`,
      eventId
    );
  }

  purgeExpiredEvents(nowMs = Date.now()): {
    purgedEventIds: string[];
    nextRetentionMs: number | null;
  } {
    this.ensureProgressSchemaSync();
    const expiredIds = new Set<string>();
    let nextRetentionMs: number | null = null;

    const track = (eventId: string, retentionMs: number) => {
      if (!Number.isFinite(retentionMs)) return;
      if (nowMs >= retentionMs) {
        expiredIds.add(eventId);
      } else if (nextRetentionMs === null || retentionMs < nextRetentionMs) {
        nextRetentionMs = retentionMs;
      }
    };

    const eventRows = this.storage.exec<ShardEventRow>(
      `SELECT event_id, metadata_json FROM shard_published_events`
    ).rows;
    for (const row of eventRows) {
      const meta = JSON.parse(row.metadata_json) as EventRetentionMeta;
      track(row.event_id, meta.retentionExpiresAtMs);
    }

    const resultRows = this.storage.exec<{
      event_id: string;
      max_ret: number;
    }>(
      `SELECT event_id, MAX(retention_expires_at_ms) AS max_ret FROM shard_results GROUP BY event_id`
    ).rows;
    for (const row of resultRows) {
      track(row.event_id, row.max_ret);
    }

    const purgedEventIds = Array.from(expiredIds);
    for (const eventId of purgedEventIds) {
      this.purgeEventData(eventId);
    }
    return { purgedEventIds, nextRetentionMs };
  }
}
