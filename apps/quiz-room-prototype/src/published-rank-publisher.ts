import { createHash } from 'node:crypto';
import type { LiveRankIndexEngine } from './live-rank';
import {
  buildPublishedRankDirectory,
  RANK_DIRECTORY_FANOUT,
} from './published-rank-directory';
import {
  type PublishedRankProjection,
  RANK_MANIFEST_LANES,
  type RankProjectionNamespace,
  toPublishedRankEntry,
} from './published-rank-projection';
import {
  ensureRankProjectionOutbox,
  type ReadRankPart,
  readRankSourcePart,
  resolveRankProjectionPayload,
} from './rank-projection-outbox';
import {
  EXPIRED_RANK_LANE,
  inRankWriteBatches,
  MAX_PARTS_PER_ALARM,
  renewRankReplicaLanes,
  stageRankReplica,
} from './rank-projection-transfer';
import type { RoomStorageBackend, SqlRow } from './sqlite-adapter';

const RENEW_MS = 12 * 60 * 60 * 1000;
const IDLE_EXPIRY_MS = 2 * RENEW_MS;
const RENEW_GUARD_MS = 5 * 60 * 1000;
interface JournalRow extends SqlRow {
  current_json: string | null;
  pending_json: string | null;
  renewed_at_ms: number;
  renew_cursor: number | null;
}

interface VersionRow extends SqlRow {
  part_key: string;
  version: number;
  fingerprint: string | null;
}

type ProjectionSource = ReturnType<LiveRankIndexEngine['getProjectionSource']>;
type ProjectionLedger = Pick<
  PublishedRankProjection,
  'generation' | 'rankVersion' | 'moderationKey'
>;

export class PublishedRankPublisher {
  private initialized = false;
  constructor(
    private readonly db: RoomStorageBackend,
    private readonly replicas: RankProjectionNamespace,
    private readonly readPart: ReadRankPart = readRankSourcePart(db)
  ) {}

  private initialize() {
    if (this.initialized) return;
    ensureRankProjectionOutbox(this.db);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS live_rank_projection_journal(
        event_id TEXT PRIMARY KEY, current_json TEXT, pending_json TEXT,
        renewed_at_ms INTEGER NOT NULL DEFAULT 0, renew_cursor INTEGER
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS live_rank_projection_versions(
        event_id TEXT NOT NULL, part_key TEXT NOT NULL, version INTEGER NOT NULL,
        fingerprint TEXT, PRIMARY KEY(event_id,part_key)
      ) WITHOUT ROWID;
    `);
    this.initialized = true;
  }

  private getJournal(eventId: string) {
    this.initialize();
    return this.db.exec<JournalRow>(
      'SELECT current_json,pending_json,renewed_at_ms,renew_cursor FROM live_rank_projection_journal WHERE event_id=?',
      eventId
    ).rows[0];
  }

  hasPending(eventId: string) {
    const journal = this.getJournal(eventId);
    return Boolean(journal?.pending_json || journal?.renew_cursor != null);
  }

  /**
   * Freeze references and the small directory pages. Large row payloads are
   * only read when drained, or when a source write would replace a pinned row.
   */
  prepare(
    eventId: string,
    source: ProjectionSource,
    moderationKey: string,
    nowMs: number
  ) {
    const journal = this.getJournal(eventId);
    if (journal?.pending_json || journal?.renew_cursor != null) return;
    const previous = journal?.current_json
      ? (JSON.parse(journal.current_json) as ProjectionLedger)
      : undefined;
    const age = nowMs - (journal?.renewed_at_ms ?? 0);
    const rebuild = !previous || age >= IDLE_EXPIRY_MS;
    if (!rebuild && age >= RENEW_MS) {
      this.db.exec(
        'UPDATE live_rank_projection_journal SET renew_cursor=0 WHERE event_id=?',
        eventId
      );
      return;
    }
    const rankVersion = source.manifest?.version ?? 0;
    if (
      !rebuild &&
      previous.rankVersion === rankVersion &&
      previous.moderationKey === moderationKey
    )
      return;

    const ranges = (source.manifest?.ranges ?? []).map(
      ({ minKey: _minKey, ...range }) => range
    );
    const generation = (previous?.generation ?? 0) + 1;
    const prior = new Map(
      this.db
        .exec<VersionRow>(
          'SELECT part_key,version,fingerprint FROM live_rank_projection_versions WHERE event_id=?',
          eventId
        )
        .rows.map((part) => [part.part_key, part])
    );
    this.db.transactionSync(() => {
      for (const { rangeId, version } of ranges) {
        const key = `range:${rangeId}`;
        if (rebuild || prior.get(key)?.version !== version)
          this.enqueue(eventId, key, version);
      }
      for (const [group, version] of Object.entries(source.locatorVersions)) {
        const key = `locator:${group}`;
        if (rebuild || prior.get(key)?.version !== version)
          this.enqueue(eventId, key, version);
      }

      const rangeDirectory =
        ranges.length > RANK_DIRECTORY_FANOUT
          ? buildPublishedRankDirectory(ranges, (key, payload) => {
              const fingerprint = createHash('sha256')
                .update(payload)
                .digest('hex');
              const before = prior.get(key);
              const matching = before?.fingerprint === fingerprint;
              if (!rebuild && matching) return before.version;
              const version = matching ? before.version : generation;
              this.enqueue(eventId, key, version, payload, fingerprint);
              return version;
            })
          : undefined;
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
        ranges: rangeDirectory ? [] : ranges,
        rangeDirectory,
        locatorVersions: source.locatorVersions,
      };
      this.db.exec(
        `INSERT INTO live_rank_projection_journal(event_id,pending_json,renewed_at_ms) VALUES(?,?,?)
         ON CONFLICT(event_id) DO UPDATE SET pending_json=excluded.pending_json,renewed_at_ms=excluded.renewed_at_ms`,
        eventId,
        JSON.stringify(snapshot),
        rebuild ? nowMs : (journal?.renewed_at_ms ?? nowMs)
      );
    });
  }

  private enqueue(
    eventId: string,
    key: string,
    version: number,
    payload: string | null = null,
    fingerprint: string | null = null
  ) {
    this.db.exec(
      'INSERT INTO live_rank_projection_outbox VALUES(?,?,?,?,?)',
      eventId,
      key,
      version,
      payload,
      fingerprint
    );
  }

  private async advanceRenewal(
    eventId: string,
    journal: JournalRow,
    nowMs: number
  ) {
    const cursor = journal.renew_cursor;
    if (cursor === null) return;
    const next =
      nowMs - journal.renewed_at_ms >= IDLE_EXPIRY_MS - RENEW_GUARD_MS
        ? EXPIRED_RANK_LANE
        : await renewRankReplicaLanes(this.replicas, eventId, cursor);
    // Anchor a successful cycle at the earliest possible lane renewal.
    const renewedAt = next === null ? journal.renewed_at_ms + RENEW_MS : null;
    this.db.exec(
      'UPDATE live_rank_projection_journal SET renew_cursor=?,renewed_at_ms=COALESCE(?,renewed_at_ms) WHERE event_id=?',
      next === EXPIRED_RANK_LANE ? null : next,
      next === EXPIRED_RANK_LANE ? nowMs - IDLE_EXPIRY_MS : renewedAt,
      eventId
    );
  }

  async advance(eventId: string, nowMs = Date.now()): Promise<void> {
    const journal = this.getJournal(eventId);
    const pending = journal?.pending_json;
    if (!pending) {
      if (journal?.renew_cursor != null)
        await this.advanceRenewal(eventId, journal, nowMs);
      return;
    }
    const rows = this.db.exec<VersionRow>(
      'SELECT part_key,version,fingerprint FROM live_rank_projection_outbox WHERE event_id=? ORDER BY part_key LIMIT ?',
      eventId,
      MAX_PARTS_PER_ALARM
    ).rows;
    if (rows.length) {
      await inRankWriteBatches(rows, async (batch) => {
        await Promise.all(
          batch.map((row) =>
            stageRankReplica(
              this.replicas,
              eventId,
              row.part_key,
              row.version,
              resolveRankProjectionPayload(
                this.db,
                this.readPart,
                eventId,
                row.part_key,
                row.version
              )
            )
          )
        );
        this.db.transactionSync(() => {
          for (const row of batch) {
            this.db.exec(
              'INSERT OR REPLACE INTO live_rank_projection_versions VALUES(?,?,?,?)',
              eventId,
              row.part_key,
              row.version,
              row.fingerprint
            );
            this.db.exec(
              'DELETE FROM live_rank_projection_outbox WHERE event_id=? AND part_key=?',
              eventId,
              row.part_key
            );
          }
        });
      });
      return;
    }
    const { generation, rankVersion, moderationKey } = JSON.parse(
      pending
    ) as PublishedRankProjection;
    await inRankWriteBatches(
      Array.from({ length: RANK_MANIFEST_LANES }, (_, lane) => lane),
      async (lanes) => {
        await Promise.all(
          lanes.map((lane) =>
            stageRankReplica(
              this.replicas,
              eventId,
              'manifest',
              generation,
              pending,
              lane
            )
          )
        );
      }
    );
    this.db.exec(
      'UPDATE live_rank_projection_journal SET current_json=?,pending_json=NULL WHERE event_id=?',
      JSON.stringify({
        generation,
        rankVersion,
        moderationKey,
      } satisfies ProjectionLedger),
      eventId
    );
  }
}
