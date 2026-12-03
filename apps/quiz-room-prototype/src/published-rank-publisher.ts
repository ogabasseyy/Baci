import type { LiveRankEntry, LiveRankIndexEngine } from './live-rank';
import {
  type PublishedRankProjection,
  RANK_MANIFEST_LANES,
  type RankProjectionNamespace,
  rankProjectionStub,
  toPublishedRankEntry,
} from './published-rank-projection';
import type { RoomStorageBackend, SqlRow } from './sqlite-adapter';

const MAX_PARTS_PER_ALARM = 32;
const WRITE_CONCURRENCY = 8;
const REFRESH_REUSED_PARTS_MS = 12 * 60 * 60 * 1000;

interface JournalRow extends SqlRow {
  current_json: string | null;
  pending_json: string | null;
  rebuilt_at_ms: number;
}

interface PartRow extends SqlRow {
  part_key: string;
  version: number;
  payload: string;
}

type ProjectionSource = ReturnType<LiveRankIndexEngine['getProjectionSource']>;
type ProjectionLedger = Pick<
  PublishedRankProjection,
  'generation' | 'rankVersion' | 'moderationKey' | 'ranges' | 'locatorVersions'
>;

export class PublishedRankPublisher {
  private initialized = false;

  constructor(
    private readonly db: RoomStorageBackend,
    private readonly replicas: RankProjectionNamespace
  ) {}

  private initialize() {
    if (this.initialized) return;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS live_rank_projection_journal(
        event_id TEXT PRIMARY KEY, current_json TEXT, pending_json TEXT,
        rebuilt_at_ms INTEGER NOT NULL DEFAULT 0
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS live_rank_projection_outbox(
        event_id TEXT NOT NULL, part_key TEXT NOT NULL, version INTEGER NOT NULL,
        payload TEXT NOT NULL, PRIMARY KEY(event_id,part_key)
      ) WITHOUT ROWID;
    `);
    this.initialized = true;
  }

  hasPending(eventId: string) {
    this.initialize();
    return Boolean(this.getJournal(eventId)?.pending_json);
  }

  private getJournal(eventId: string) {
    return this.db.exec<JournalRow>(
      'SELECT current_json, pending_json, rebuilt_at_ms FROM live_rank_projection_journal WHERE event_id=?',
      eventId
    ).rows[0];
  }

  /**
   * Synchronously freeze one consistent set of dirty components from SQLite.
   * The outbox is durable across alarms, and later source publishes do not
   * mutate bytes belonging to this projection generation.
   */
  prepare(
    eventId: string,
    source: ProjectionSource,
    moderationKey: string,
    nowMs: number
  ) {
    this.initialize();
    const journal = this.getJournal(eventId);
    if (journal?.pending_json) return;
    const previous = journal?.current_json
      ? (JSON.parse(journal.current_json) as ProjectionLedger)
      : undefined;
    const rankVersion = source.manifest?.version ?? 0;
    const fullBuild =
      !previous ||
      nowMs - (journal?.rebuilt_at_ms ?? 0) >= REFRESH_REUSED_PARTS_MS;
    if (
      !fullBuild &&
      previous.rankVersion === rankVersion &&
      previous.moderationKey === moderationKey
    )
      return;

    const ranges = (source.manifest?.ranges ?? []).map(
      ({ minKey: _minKey, ...range }) => range
    );
    const generation = (previous?.generation ?? 0) + 1;
    const snapshot: PublishedRankProjection = {
      generation,
      rankVersion,
      merchantId: source.manifest?.merchantId ?? 'unknown',
      participantCount: source.manifest?.totalCount ?? 0,
      moderationKey,
      top100: source.top100().map(({ rank, entry }) => ({
        rank,
        entry: toPublishedRankEntry(entry),
      })),
      ranges,
      locatorVersions: source.locatorVersions,
    };
    const priorRanges = new Map(
      previous?.ranges.map(({ rangeId, version }) => [rangeId, version])
    );
    this.db.transactionSync(() => {
      for (const { rangeId, version } of ranges) {
        if (fullBuild || priorRanges.get(rangeId) !== version)
          this.enqueue(
            eventId,
            `range:${rangeId}`,
            version,
            this.projectRange(source.range(rangeId, version))
          );
      }
      for (const [group, version] of Object.entries(source.locatorVersions)) {
        if (fullBuild || previous?.locatorVersions[group] !== version)
          this.enqueue(
            eventId,
            `locator:${group}`,
            version,
            JSON.stringify(source.locators(group))
          );
      }
      this.db.exec(
        `INSERT INTO live_rank_projection_journal(event_id,pending_json,rebuilt_at_ms) VALUES(?,?,?)
         ON CONFLICT(event_id) DO UPDATE SET pending_json=excluded.pending_json,rebuilt_at_ms=excluded.rebuilt_at_ms`,
        eventId,
        JSON.stringify(snapshot),
        fullBuild ? nowMs : (journal?.rebuilt_at_ms ?? nowMs)
      );
    });
  }

  private projectRange(payload: string) {
    return JSON.stringify(
      (JSON.parse(payload) as LiveRankEntry[]).map(toPublishedRankEntry)
    );
  }

  private enqueue(
    eventId: string,
    key: string,
    version: number,
    payload: string
  ) {
    this.db.exec(
      'INSERT INTO live_rank_projection_outbox VALUES(?,?,?,?)',
      eventId,
      key,
      version,
      payload
    );
  }

  private async stage(
    eventId: string,
    key: string,
    version: number,
    payload: string,
    lane?: number
  ) {
    const res = await rankProjectionStub(
      this.replicas,
      eventId,
      key,
      lane
    ).fetch('https://projection.internal/internal/stage', {
      method: 'POST',
      body: JSON.stringify({ eventId, key, version, payload }),
    });
    if (!res.ok) throw new Error('Unable to stage a quiz rank projection');
  }

  /** One bounded write batch per alarm, or pointer publication after all data. */
  async advance(eventId: string): Promise<void> {
    this.initialize();
    const pending = this.getJournal(eventId)?.pending_json;
    if (!pending) return;
    const rows = this.db.exec<PartRow>(
      'SELECT part_key,version,payload FROM live_rank_projection_outbox WHERE event_id=? ORDER BY part_key LIMIT ?',
      eventId,
      MAX_PARTS_PER_ALARM
    ).rows;
    if (rows.length) {
      for (let index = 0; index < rows.length; index += WRITE_CONCURRENCY) {
        const batch = rows.slice(index, index + WRITE_CONCURRENCY);
        await Promise.all(
          batch.map((row) =>
            this.stage(eventId, row.part_key, row.version, row.payload)
          )
        );
        this.db.transactionSync(() => {
          for (const row of batch)
            this.db.exec(
              'DELETE FROM live_rank_projection_outbox WHERE event_id=? AND part_key=?',
              eventId,
              row.part_key
            );
        });
      }
      return;
    }

    // Every component is now available by exact key and revision. Individual
    // pointer lanes may advance at different times, but each points to a
    // complete, independently readable generation.
    const { generation, rankVersion, moderationKey, ranges, locatorVersions } =
      JSON.parse(pending) as PublishedRankProjection;
    for (let lane = 0; lane < RANK_MANIFEST_LANES; lane += WRITE_CONCURRENCY) {
      await Promise.all(
        Array.from(
          { length: Math.min(WRITE_CONCURRENCY, RANK_MANIFEST_LANES - lane) },
          (_, index) =>
            this.stage(eventId, 'manifest', generation, pending, lane + index)
        )
      );
    }
    this.db.exec(
      'UPDATE live_rank_projection_journal SET current_json=?,pending_json=NULL WHERE event_id=?',
      JSON.stringify({
        generation,
        rankVersion,
        moderationKey,
        ranges,
        locatorVersions,
      } satisfies ProjectionLedger),
      eventId
    );
  }
}
