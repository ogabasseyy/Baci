import type { LiveRankEntry } from './live-rank';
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
  initialize() {
    const exists = this.storage.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='live_published_locators'"
    ).rows.length;
    if (exists) return;
    // Ranges are the authoritative migration input, including when a newer best
    // attempt has already arrived but hasn't been published.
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
