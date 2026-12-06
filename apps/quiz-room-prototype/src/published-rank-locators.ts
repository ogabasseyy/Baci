import type { LiveRankEntry } from './live-rank';
import {
  locatorGroup,
  type RankLocatorGroup,
} from './published-rank-projection';
import type { RoomStorageBackend, SqlRow } from './sqlite-adapter';

interface LocatorRow extends SqlRow {
  customer_id: string;
  score: number;
  elapsed_ms: number;
  submitted_at_ms: number;
  attempt_id: string;
  merchant_id: string;
}

export class PublishedRankLocators {
  constructor(private readonly storage: RoomStorageBackend) {}
  initialize(trackProjections = false) {
    const exists = this.storage.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='live_published_locators'"
    ).rows.length;

    // Ranges are the authoritative migration input, including when a newer best
    // attempt has already arrived but hasn't been published.
    if (!exists)
      this.storage.transactionSync(() => {
        this.storage.exec(`
   CREATE TABLE live_published_locators(
    event_id TEXT NOT NULL, suffix TEXT NOT NULL, customer_id TEXT NOT NULL,
    merchant_id TEXT NOT NULL, attempt_id TEXT NOT NULL, score INTEGER NOT NULL,
    elapsed_ms INTEGER NOT NULL, submitted_at_ms INTEGER NOT NULL,
    PRIMARY KEY(event_id,suffix,customer_id)
   ) WITHOUT ROWID;
   INSERT INTO live_published_locators
   SELECT r.event_id,substr(x.value->>'$.customerId',-3),x.value->>'$.customerId',
      x.value->>'$.merchantId',x.value->>'$.attemptId',x.value->>'$.score',
      x.value->>'$.elapsedMs',x.value->>'$.submittedAtMs'
   FROM live_rank_ranges r,json_each(r.entries_json) x;
  `);
      });
    return this.initializeProjectionGroups(trackProjections);
  }

  private initializeProjectionGroups(trackProjections: boolean) {
    const exists = this.storage.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='live_rank_locator_groups'"
    ).rows.length;
    if (exists) return true;
    if (!trackProjections) return false;
    this.storage.transactionSync(() => {
      this.storage.exec(`
        CREATE INDEX IF NOT EXISTS live_published_locator_group
           ON live_published_locators(event_id, substr(suffix,-2));
        CREATE TABLE live_rank_locator_groups(
          event_id TEXT NOT NULL, group_id TEXT NOT NULL, version INTEGER NOT NULL,
          PRIMARY KEY(event_id,group_id)
        ) WITHOUT ROWID;
        INSERT INTO live_rank_locator_groups
        SELECT l.event_id,substr(l.suffix,-2),m.manifest_json->>'$.version'
        FROM live_published_locators l JOIN live_rank_manifest m USING(event_id)
        GROUP BY l.event_id,substr(l.suffix,-2);
      `);
    });
    return true;
  }

  markProjectionGroups(
    eventId: string,
    customerIds: Iterable<string>,
    version: number
  ) {
    const groups = new Set(Array.from(customerIds, locatorGroup));
    let written = 0;
    for (const group of groups) {
      written += this.storage.exec(
        'INSERT OR REPLACE INTO live_rank_locator_groups VALUES(?,?,?)',
        eventId,
        group,
        version
      ).rowsWritten;
    }
    return written;
  }

  projectionGroupVersions(eventId: string): Record<string, number> {
    return Object.fromEntries(
      this.storage
        .exec<{ group_id: string; version: number }>(
          'SELECT group_id, version FROM live_rank_locator_groups WHERE event_id=?',
          eventId
        )
        .rows.map(({ group_id, version }) => [group_id, version])
    );
  }

  projectionGroupVersion(eventId: string, group: string): number | undefined {
    return this.storage.exec<{ version: number }>(
      'SELECT version FROM live_rank_locator_groups WHERE event_id=? AND group_id=?',
      eventId,
      group
    ).rows[0]?.version;
  }

  projectionGroup(eventId: string, group: string): RankLocatorGroup {
    return Object.fromEntries(
      this.storage
        .exec<LocatorRow>(
          'SELECT customer_id,merchant_id,attempt_id,score,elapsed_ms,submitted_at_ms FROM live_published_locators WHERE event_id=? AND substr(suffix,-2)=? ORDER BY customer_id',
          eventId,
          group
        )
        .rows.map((row) => [
          row.customer_id,
          {
            score: row.score,
            elapsedMs: row.elapsed_ms,
            submittedAtMs: row.submitted_at_ms,
            attemptId: row.attempt_id,
          },
        ])
    );
  }

  publish(
    eventId: string,
    customerId: string,
    entry: LiveRankEntry | undefined
  ) {
    if (!entry)
      return this.storage.exec(
        'DELETE FROM live_published_locators WHERE event_id=? AND suffix=substr(?,-3) AND customer_id=?',
        eventId,
        customerId,
        customerId
      ).rowsWritten;
    return this.storage.exec(
      `INSERT OR REPLACE INTO live_published_locators (event_id,suffix,customer_id,merchant_id,attempt_id,score,elapsed_ms,submitted_at_ms)
    VALUES (?,substr(?,-3),?,?,?,?,?,?)`,
      eventId,
      customerId,
      customerId,
      entry.merchantId,
      entry.attemptId,
      entry.score,
      entry.elapsedMs,
      entry.submittedAtMs
    ).rowsWritten;
  }
  bucket(eventId: string, suffix: string) {
    return this.storage.exec<LocatorRow>(
      'SELECT customer_id,merchant_id,attempt_id,score,elapsed_ms,submitted_at_ms FROM live_published_locators WHERE event_id=? AND suffix=?',
      eventId,
      suffix
    ).rows;
  }
  player(eventId: string, customerId: string) {
    return this.storage.exec<LocatorRow>(
      'SELECT customer_id,merchant_id,attempt_id,score,elapsed_ms,submitted_at_ms FROM live_published_locators WHERE event_id=? AND suffix=substr(?,-3) AND customer_id=?',
      eventId,
      customerId,
      customerId
    ).rows[0];
  }
}
