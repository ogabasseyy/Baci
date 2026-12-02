import type { RoomStorageBackend } from './sqlite-adapter';

type ShardEventRow = {
  event_id: string;
  metadata_json: string;
};

interface EventRetentionMeta {
  retentionExpiresAtMs: number;
}

export class ResultShardPersistence {
  private readonly storage: RoomStorageBackend;

  constructor(storage: RoomStorageBackend) {
    this.storage = storage;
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
