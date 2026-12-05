import { QuizRoomError } from './contracts';
import type { QuizControlStateStore } from './control-state';
import type {
  LiveRankEntry,
  LiveRankManifest,
  LiveRankOrderingKey,
  LiveRankPublishResult,
  LiveRankRangeMeta,
} from './live-rank';
import {
  binarySearchEntries,
  findRangeIndexForKey,
  toOrderingKey,
} from './live-rank-order';
import { PublishedRankLocators } from './published-rank-locators';
import { locatorGroup } from './published-rank-projection';
import { PublishedRankView } from './published-rank-view';
import {
  ensureRankProjectionOutbox,
  preservePendingRankParts,
} from './rank-projection-outbox';
import type { RoomStorageBackend, SqlRow } from './sqlite-adapter';

export interface LiveRankWorkingSnapshot {
  merchantId: string;
  version: number;
  ranges: {
    rangeId: string;
    entries: LiveRankEntry[];
    dirty: boolean;
    version: number;
  }[];
  deletedRangeIds: Set<string>;
  dirtyLocators: Set<string>;
  dirtyStructure: boolean;
  customerCurrentEntry: Map<string, LiveRankEntry>;
}

interface ManifestRow extends SqlRow {
  manifest_json: string;
}

export class LiveRankSnapshotStore {
  private readonly locators: PublishedRankLocators;
  private readonly view: PublishedRankView;
  private trackProjections = false;

  constructor(
    private readonly storage: RoomStorageBackend,
    controlState: QuizControlStateStore,
    private readonly projectionEnabled: boolean
  ) {
    this.locators = new PublishedRankLocators(storage);
    this.view = new PublishedRankView(
      storage,
      controlState,
      this.locators,
      findRangeIndexForKey,
      binarySearchEntries
    );
  }

  initialize() {
    // Keep existing generations consistent if projection reads are paused.
    this.trackProjections = this.locators.initialize(this.projectionEnabled);
    if (this.trackProjections) ensureRankProjectionOutbox(this.storage);
  }

  publishInTransaction(
    eventId: string,
    state: LiveRankWorkingSnapshot,
    nowMs: number
  ): LiveRankPublishResult {
    const dirtyRanges = state.ranges.filter((r) => r.dirty);
    if (
      !state.dirtyStructure &&
      dirtyRanges.length === 0 &&
      state.deletedRangeIds.size === 0
    ) {
      return {
        version: state.version,
        published: false,
        dirtyRangesWritten: 0,
        totalRanges: state.ranges.length,
        totalEntries: state.customerCurrentEntry.size,
        rowsWrittenThisTick: 0,
        bytesWrittenThisTick: 0,
      };
    }

    const nextVersion = state.version + 1;
    let rowsWrittenThisTick = 0;
    let bytesWrittenThisTick = 0;

    if (this.trackProjections)
      rowsWrittenThisTick += preservePendingRankParts(this.storage, eventId, [
        ...Array.from(
          new Set(Array.from(state.dirtyLocators, locatorGroup)),
          (group) => `locator:${group}`
        ),
        ...Array.from(
          new Set([
            ...state.deletedRangeIds,
            ...dirtyRanges.map(({ rangeId }) => rangeId),
          ]),
          (rangeId) => `range:${rangeId}`
        ),
      ]);
    for (const id of state.dirtyLocators) {
      rowsWrittenThisTick += this.locators.publish(
        eventId,
        id,
        state.customerCurrentEntry.get(id)
      );
    }
    if (this.trackProjections)
      rowsWrittenThisTick += this.locators.markProjectionGroups(
        eventId,
        state.dirtyLocators,
        nextVersion
      );
    for (const deletedId of state.deletedRangeIds) {
      const res = this.storage.exec(
        `DELETE FROM live_rank_ranges WHERE event_id = ? AND range_id = ?`,
        eventId,
        deletedId
      );
      rowsWrittenThisTick += res.rowsWritten;
    }
    state.deletedRangeIds.clear();

    const encoder = new TextEncoder();
    for (const range of dirtyRanges) {
      range.version = nextVersion;
      range.dirty = false;
      const encoded = JSON.stringify(range.entries);
      bytesWrittenThisTick += encoder.encode(encoded).byteLength;
      const res = this.storage.exec(
        `INSERT INTO live_rank_ranges (event_id, range_id, entries_json, version)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(event_id, range_id) DO UPDATE SET
           entries_json = excluded.entries_json,
           version = excluded.version`,
        eventId,
        range.rangeId,
        encoded,
        nextVersion
      );
      rowsWrittenThisTick += res.rowsWritten;
    }

    let prefixBeforeCount = 0;
    const rangeMetas: LiveRankRangeMeta[] = [];
    for (const range of state.ranges) {
      const first = range.entries[0];
      const last = range.entries[range.entries.length - 1];
      if (!first || !last) continue;
      rangeMetas.push({
        rangeId: range.rangeId,
        minKey: toOrderingKey(first),
        maxKey: toOrderingKey(last),
        count: range.entries.length,
        prefixBeforeCount,
        version: range.version,
      });
      prefixBeforeCount += range.entries.length;
    }

    const manifest: LiveRankManifest = {
      eventId,
      merchantId: state.merchantId,
      version: nextVersion,
      totalCount: prefixBeforeCount,
      updatedAtMs: nowMs,
      ranges: rangeMetas,
    };
    const manifestEncoded = JSON.stringify(manifest);
    bytesWrittenThisTick += encoder.encode(manifestEncoded).byteLength;
    const manifestRes = this.storage.exec(
      `INSERT INTO live_rank_manifest (event_id, manifest_json)
       VALUES (?, ?)
       ON CONFLICT(event_id) DO UPDATE SET manifest_json = excluded.manifest_json`,
      eventId,
      manifestEncoded
    );
    rowsWrittenThisTick += manifestRes.rowsWritten;

    state.dirtyLocators.clear();
    state.version = nextVersion;
    state.dirtyStructure = false;

    return {
      version: nextVersion,
      published: true,
      dirtyRangesWritten: dirtyRanges.length,
      totalRanges: rangeMetas.length,
      totalEntries: prefixBeforeCount,
      rowsWrittenThisTick,
      bytesWrittenThisTick,
    };
  }

  getPublishedManifest(eventId: string): LiveRankManifest | null {
    const row = this.storage.exec<ManifestRow>(
      `SELECT event_id, manifest_json FROM live_rank_manifest WHERE event_id = ?`,
      eventId
    ).rows[0];
    if (!row) return null;
    return JSON.parse(row.manifest_json) as LiveRankManifest;
  }

  /**
   * Resolves a single player's exact tie-broken rank against the published range
   * snapshot: 1 read for player's ordering key + 1 manifest read + 1 range blob read.
   */
  getPlayerPosition(
    eventId: string,
    customerId: string,
    expectedMerchantId?: string
  ): {
    version: number;
    rank: number;
    entry: LiveRankEntry;
    totalCount: number;
  } | null {
    const subRow = this.locators.player(eventId, customerId);
    if (!subRow) return null;
    if (expectedMerchantId && subRow.merchant_id !== expectedMerchantId) {
      throw new QuizRoomError('QZ031', 'not_authorized', 403);
    }

    const manifest = this.getPublishedManifest(eventId);
    if (!manifest || manifest.ranges.length === 0) return null;

    const targetKey: LiveRankOrderingKey = {
      score: subRow.score,
      elapsedMs: subRow.elapsed_ms,
      submittedAtMs: subRow.submitted_at_ms,
      attemptId: subRow.attempt_id,
    };

    const rangeIdx = Math.min(
      findRangeIndexForKey(manifest.ranges, targetKey),
      manifest.ranges.length - 1
    );
    const rangeMeta = manifest.ranges[rangeIdx];
    if (!rangeMeta) return null;

    const rangeRow = this.storage.exec<{ entries_json: string }>(
      `SELECT range_id, entries_json, version FROM live_rank_ranges WHERE event_id = ? AND range_id = ?`,
      eventId,
      rangeMeta.rangeId
    ).rows[0];
    if (!rangeRow) return null;

    const entries = JSON.parse(rangeRow.entries_json) as LiveRankEntry[];
    const search = binarySearchEntries(entries, targetKey);
    if (!search.found) return null;
    const foundEntry = entries[search.index];
    if (!foundEntry) return null;

    return {
      version: manifest.version,
      rank: rangeMeta.prefixBeforeCount + search.index + 1,
      entry: foundEntry,
      totalCount: manifest.totalCount,
    };
  }

  getProjectionSource(eventId: string) {
    const manifest = this.getPublishedManifest(eventId);
    return {
      manifest,
      locatorVersions: this.locators.projectionGroupVersions(eventId),
      top100: () => (manifest ? this.view.topRows(manifest, 100) : []),
    };
  }

  getSharedStandings(eventId: string) {
    return this.view.getSharedStandings(
      eventId,
      this.getPublishedManifest(eventId)
    );
  }

  getPositionBucket(eventId: string, suffix: string, version: number) {
    return this.view.getPositionBucket(
      eventId,
      this.getPublishedManifest(eventId),
      suffix,
      version
    );
  }

  topRows(manifest: LiveRankManifest, limit: number) {
    return this.view.topRows(manifest, limit);
  }
}
