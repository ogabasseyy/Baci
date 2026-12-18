import type { LiveRankEntry } from './live-rank';
import { PublishedRankLocators } from './published-rank-locators';
import { toPublishedRankEntry } from './published-rank-projection';
import type { RoomStorageBackend } from './sqlite-adapter';

export type ReadRankPart = (
  eventId: string,
  key: string,
  version: number
) => string;

export function ensureRankProjectionOutbox(db: RoomStorageBackend) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS live_rank_projection_outbox(
      event_id TEXT NOT NULL, part_key TEXT NOT NULL, version INTEGER NOT NULL,
      payload TEXT, fingerprint TEXT, PRIMARY KEY(event_id,part_key)
    ) WITHOUT ROWID;
  `);
}

export function readRankSourcePart(db: RoomStorageBackend): ReadRankPart {
  const locators = new PublishedRankLocators(db);
  return (eventId, key, version) => {
    if (key.startsWith('locator:')) {
      const group = key.slice('locator:'.length);
      if (locators.projectionGroupVersion(eventId, group) !== version)
        throw new Error('Published rank locator revision is missing');
      return JSON.stringify(locators.projectionGroup(eventId, group));
    }
    if (key.startsWith('range:')) {
      const row = db.exec<{ entries_json: string }>(
        'SELECT entries_json FROM live_rank_ranges WHERE event_id=? AND range_id=? AND version=?',
        eventId,
        key.slice('range:'.length),
        version
      ).rows[0];
      if (row) return row.entries_json;
    }
    throw new Error('Published rank range revision is missing');
  };
}

/**
 * Preserve only a component pinned by an outstanding generation before an
 * authoritative rank write replaces it. Called inside the source transaction.
 */
export function preservePendingRankParts(
  db: RoomStorageBackend,
  eventId: string,
  keys: readonly string[]
) {
  const read = readRankSourcePart(db);
  let written = 0;
  for (const key of keys) {
    const pending = db.exec<{ version: number }>(
      'SELECT version FROM live_rank_projection_outbox WHERE event_id=? AND part_key=? AND payload IS NULL',
      eventId,
      key
    ).rows[0];
    if (!pending) continue;
    written += db.exec(
      'UPDATE live_rank_projection_outbox SET payload=? WHERE event_id=? AND part_key=?',
      read(eventId, key, pending.version),
      eventId,
      key
    ).rowsWritten;
  }
  return written;
}

export function resolveRankProjectionPayload(
  db: RoomStorageBackend,
  read: ReadRankPart,
  eventId: string,
  key: string,
  version: number
) {
  // A source mutation can fill the pinned outbox row while an earlier chunk
  // is awaiting its writes. Re-read the row before resolving its payload.
  const frozen = db.exec<{ payload: string | null }>(
    'SELECT payload FROM live_rank_projection_outbox WHERE event_id=? AND part_key=?',
    eventId,
    key
  ).rows[0]?.payload;
  const body = frozen ?? read(eventId, key, version);
  return key.startsWith('range:')
    ? JSON.stringify(
        (JSON.parse(body) as LiveRankEntry[]).map(toPublishedRankEntry)
      )
    : body;
}
