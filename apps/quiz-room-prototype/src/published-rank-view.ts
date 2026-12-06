import type { QuizControlStateStore } from './control-state';
import { sha256Hex } from './crypto';
import type {
  LiveRankEntry,
  LiveRankManifest,
  LiveRankOrderingKey,
  LiveRankRangeMeta,
} from './live-rank';
import type { PublishedRankLocators } from './published-rank-locators';
import type { FanoutEntry, PlayerBucket, SharedStandings } from './read-fanout';
import type { RoomStorageBackend, SqlRow } from './sqlite-adapter';

interface RangeRow extends SqlRow {
  entries_json: string;
}

export class PublishedRankView {
  constructor(
    private readonly storage: RoomStorageBackend,
    private readonly controlState: QuizControlStateStore,
    private readonly locators: PublishedRankLocators,
    private readonly findRangeIndexForKey: (
      ranges: readonly LiveRankRangeMeta[],
      key: LiveRankOrderingKey
    ) => number,
    private readonly binarySearchEntries: (
      entries: readonly LiveRankEntry[],
      key: LiveRankOrderingKey
    ) => { found: boolean; index: number }
  ) {}

  topRows(manifest: LiveRankManifest, limit: number) {
    const topRaw: { rank: number; entry: LiveRankEntry }[] = [];

    for (const meta of manifest.ranges) {
      if (topRaw.length >= limit) break;
      const rangeRow = this.storage.exec<RangeRow>(
        `SELECT range_id, entries_json, version FROM live_rank_ranges WHERE event_id = ? AND range_id = ?`,
        manifest.eventId,
        meta.rangeId
      ).rows[0];
      if (!rangeRow) continue;
      const entries = JSON.parse(rangeRow.entries_json) as LiveRankEntry[];
      for (let i = 0; i < entries.length && topRaw.length < limit; i += 1) {
        const item = entries[i];
        if (!item) continue;
        topRaw.push({
          rank: meta.prefixBeforeCount + i + 1,
          entry: item,
        });
      }
    }

    return topRaw;
  }
  private async sharedEntry(
    eventId: string,
    rank: number,
    item: LiveRankEntry
  ): Promise<FanoutEntry> {
    return {
      match: await sha256Hex(JSON.stringify([eventId, item.customerId])),
      entry: {
        displayName: await this.controlState.resolveDisplayName(
          eventId,
          item.attemptId,
          item.customerId,
          item.leaderboardUsername
        ),
        rank,
        score: item.score,
        status: item.attemptStatus,
        submittedAt: new Date(item.submittedAtMs).toISOString(),
        totalTimeSeconds: item.elapsedMs / 1000,
      },
    };
  }
  async getSharedStandings(
    eventId: string,
    manifest: LiveRankManifest | null
  ): Promise<SharedStandings> {
    if (!manifest)
      return {
        merchantId: 'unknown',
        version: 0,
        participantCount: 0,
        top100: [],
      };
    return {
      merchantId: manifest.merchantId,
      version: manifest.version,
      participantCount: manifest.totalCount,
      top100: await Promise.all(
        this.topRows(manifest, 100).map((row) =>
          this.sharedEntry(eventId, row.rank, row.entry)
        )
      ),
    };
  }
  async getPositionBucket(
    eventId: string,
    manifest: LiveRankManifest | null,
    suffix: string,
    version: number
  ): Promise<PlayerBucket> {
    if (!manifest)
      return {
        version: 0,
        players: [],
        refreshedStandings: await this.getSharedStandings(eventId, manifest),
      };
    // Capture both the replacement top 100 and bucket from the same SQLite state
    // before yielding to another publication.
    const refreshed =
      manifest.version === version
        ? undefined
        : this.getSharedStandings(eventId, manifest);
    const locators = this.locators.bucket(eventId, suffix);
    const ranges = new Map<string, LiveRankEntry[]>();
    const positions: Promise<FanoutEntry>[] = [];
    for (const row of locators) {
      const target = {
        score: row.score,
        elapsedMs: row.elapsed_ms,
        submittedAtMs: row.submitted_at_ms,
        attemptId: row.attempt_id,
      };
      const range =
        manifest.ranges[this.findRangeIndexForKey(manifest.ranges, target)];
      if (!range || range.prefixBeforeCount + range.count <= 100) continue;
      let entries = ranges.get(range.rangeId);
      if (!entries) {
        const stored = this.storage.exec<RangeRow>(
          'SELECT entries_json FROM live_rank_ranges WHERE event_id=? AND range_id=?',
          eventId,
          range.rangeId
        ).rows[0];
        if (!stored) continue;
        entries = JSON.parse(stored.entries_json) as LiveRankEntry[];
        ranges.set(range.rangeId, entries);
      }
      const position = this.binarySearchEntries(entries, target);
      const item = position.found ? entries[position.index] : undefined;
      const rank = range.prefixBeforeCount + position.index + 1;
      if (
        item &&
        rank > 100 &&
        item.customerId === row.customer_id &&
        item.merchantId === manifest.merchantId
      ) {
        positions.push(this.sharedEntry(eventId, rank, item));
      }
    }
    return {
      version: manifest.version,
      players: await Promise.all(positions),
      refreshedStandings: await refreshed,
    };
  }
}
