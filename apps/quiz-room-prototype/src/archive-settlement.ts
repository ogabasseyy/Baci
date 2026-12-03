import { settleArchiveCandidates } from './archive-candidates';
import { ArchiveExclusions } from './archive-exclusions';
import {
  type ArchiveCursor,
  readArchivePage,
  verifySignedRoomSeal,
} from './archive-page-reader';
import { ArchiveRanking } from './archive-ranking';
import { archiveResultMetadata } from './archive-result-metadata';
import type { QuizRoomSealManifest } from './contracts';
import { CoordinatorPrivacyStore } from './coordinator-privacy-store';
import type { MaterializeShardsPayload } from './materialize-shards-validation';
import type { PublishedShardEventMetadata } from './result-shard';
import type { RoomStorageBackend } from './sqlite-adapter';

export interface ArchiveEvent {
  eventId: string;
  endsAtMs: number;
  expectedRoomIds: readonly string[];
  manifestChecksumSha256: string | null;
  allRoomsSealed: boolean;
  cancelled?: boolean;
}
type Step = {
  phase:
    | 'exclusions'
    | 'load'
    | 'award'
    | 'publish'
    | 'metadata'
    | 'cancelled_receipts'
    | 'cancelled_metadata'
    | 'done';
  version?: string;
  cursor: number;
  awards: string[];
  part?: ArchiveCursor;
  exclusionCursor?: string;
};
interface Services {
  read(key: string): Promise<string>;
  secret: string;
  rpc(name: string, body: Record<string, unknown>): Promise<unknown>;
  materialize(payload: MaterializeShardsPayload): Promise<void>;
  metadata(shard: number, meta: PublishedShardEventMetadata): Promise<void>;
  markMaterialized(eventId: string, participantCount: number): Promise<void>;
  shards: number;
}

export class ArchiveSettlement {
  constructor(private readonly db: RoomStorageBackend) {
    db.exec(`CREATE TABLE IF NOT EXISTS settlement_archive_seals(room TEXT PRIMARY KEY,manifest TEXT NOT NULL);
     CREATE TABLE IF NOT EXISTS settlement_archive_metadata(event TEXT PRIMARY KEY,metadata TEXT NOT NULL); CREATE TABLE IF NOT EXISTS settlement_archive_job(id INTEGER PRIMARY KEY,event TEXT NOT NULL,state TEXT NOT NULL);`);
  }
  record(seal: QuizRoomSealManifest) {
    if (!seal.archive) return;
    this.db.transactionSync(() => {
      this.db.exec(
        'INSERT OR IGNORE INTO settlement_archive_seals(room,manifest) VALUES (?,?)',
        seal.roomId,
        JSON.stringify(seal)
      );
      // The coordinator is addressed by event ID, so each SQLite database owns one job.
      this.db.exec(
        'INSERT OR IGNORE INTO settlement_archive_job(id,event,state) VALUES(1,?,?)',
        seal.eventId,
        JSON.stringify({ phase: 'exclusions', cursor: 0, awards: [] })
      );
    });
  }
  pendingEvent(): string | null {
    return (
      this.db.exec<{ event: string }>(
        "SELECT event FROM settlement_archive_job WHERE json_extract(state,'$.phase') <> 'done'"
      ).rows[0]?.event ?? null
    );
  }
  committedVersion(event: string): string | null {
    return (
      this.db.exec<{ version: string }>(
        "SELECT json_extract(state,'$.version') AS version FROM settlement_archive_job WHERE event=? AND json_extract(state,'$.phase')='done'",
        event
      ).rows[0]?.version ?? null
    );
  }
  publishedEvent(eventId: string) {
    const row = this.db.exec<{ state: string }>(
      "SELECT state FROM settlement_archive_job WHERE event=? AND json_extract(state,'$.phase')='done'",
      eventId
    ).rows[0];
    if (!row) return null;
    const {
      version: publicationVersion,
      publishedAtMs,
      eventStatus,
    } = JSON.parse(row.state) as {
      version: string;
      publishedAtMs: number;
      eventStatus: 'completed' | 'cancelled';
    };
    return { publicationVersion, publishedAtMs, eventStatus };
  }
  async advance(event: ArchiveEvent, deps: Services) {
    if (!event.allRoomsSealed || !event.manifestChecksumSha256) return;
    const { eventId } = event;
    const row = this.db.exec<{ state: string }>(
      'SELECT state FROM settlement_archive_job WHERE event=?',
      eventId
    ).rows[0];
    if (!row) return;
    const state = JSON.parse(row.state) as Step;
    if (state.phase === 'done') return;
    const version = event.manifestChecksumSha256;
    if (state.version && state.version !== version)
      throw new Error('Archive settlement publication version changed');
    const save = (
      phase: Step['phase'],
      cursor: number,
      awards = state.awards,
      part?: Step['part'],
      exclusionCursor?: string
    ) => {
      const updated = this.db.exec(
        'UPDATE settlement_archive_job SET state=? WHERE event=? AND state=? RETURNING id',
        JSON.stringify({
          phase,
          cursor,
          awards,
          version,
          part,
          exclusionCursor,
        }),
        eventId,
        row.state
      );
      // A stale step must roll back any writes in its checkpoint transaction.
      if (updated.rows.length !== 1)
        throw new Error('Archive settlement step changed');
    };
    const sealFor = (room: string) => {
      const entry = this.db.exec<{ manifest: string }>(
        'SELECT manifest FROM settlement_archive_seals WHERE room=?',
        room
      ).rows[0];
      if (!entry) throw new Error('Expected room archive missing');
      return JSON.parse(entry.manifest) as QuizRoomSealManifest;
    };
    const first = sealFor(event.expectedRoomIds[0] ?? '');
    if (!first.archiveEvent) throw new Error('Missing archived event identity');
    const rank = new ArchiveRanking(this.db);
    const exclusions = new ArchiveExclusions(this.db);
    if (
      (event.cancelled || first.eventStatus === 'cancelled') &&
      state.phase !== 'cancelled_receipts' &&
      state.phase !== 'cancelled_metadata'
    ) {
      save('cancelled_receipts', 0, []);
      return;
    }
    if (state.phase === 'cancelled_receipts') {
      const room = event.expectedRoomIds[state.cursor];
      if (!room) throw new Error('Expected room archive missing');
      await verifySignedRoomSeal(sealFor(room), eventId, room, deps.secret);
      const next = state.cursor + 1;
      if (next === event.expectedRoomIds.length) save('cancelled_metadata', 0);
      else save('cancelled_receipts', next);
      return;
    }
    if (state.phase === 'exclusions') {
      const result = await deps.rpc('read_quiz_edge_exclusions_v3', {
        p_event_id: eventId,
        p_publication_version: version,
        p_after_key: state.exclusionCursor ?? null,
        p_limit: 500,
      });
      this.db.transactionSync(() => {
        const next = exclusions.storePage(result);
        if (next === state.exclusionCursor)
          throw new Error('Repeated exclusion cursor');
        if (next) save('exclusions', 0, state.awards, undefined, next);
        else save('load', 0);
      });
      return;
    }
    if (state.phase === 'load') {
      const room = event.expectedRoomIds[state.cursor];
      if (room === undefined) {
        rank.prepare();
        save('award', 0);
        return;
      }
      const seal = sealFor(room);
      const { rows, next } = await readArchivePage(
        seal,
        eventId,
        room,
        state.part,
        deps
      );
      if (!rows.length) {
        save('load', state.cursor + 1);
        return;
      }
      const eligible = await exclusions.eligible(eventId, rows);
      this.db.transactionSync(() => {
        rank.add(eligible);
        if (next) save('load', state.cursor, state.awards, next);
        else save('load', state.cursor + 1);
      });
      return;
    }
    if (state.phase === 'award') {
      const decision = await settleArchiveCandidates(
        event,
        version,
        rank.page(0, 501),
        deps
      );
      this.db.transactionSync(() => {
        if (decision.excludedAttemptIds.length) {
          rank.exclude(decision.excludedAttemptIds);
          rank.prepare();
        }
        if (decision.awardAttemptIds)
          save('publish', 0, decision.awardAttemptIds);
        else save('award', 0);
      });
      return;
    }
    const meta = archiveResultMetadata(
      this.db,
      rank,
      first,
      version,
      event.endsAtMs,
      state.phase === 'cancelled_metadata'
    );
    if (state.phase === 'publish') {
      const page = rank.page(state.cursor, 64);
      if (!page.length) {
        save('metadata', 0);
        return;
      }
      const records = page.map((r) => ({
        eventId,
        merchantId: r.merchantId,
        customerId: r.customerId,
        userId: r.userId,
        attemptId: r.attemptId,
        leaderboardUsername: r.leaderboardUsername,
        rank: r.rank,
        score: r.score,
        totalQuestions: r.totalQuestions,
        attemptStatus: r.status as 'submitted' | 'scored',
        submittedAtMs: r.submittedAtMs,
        totalTimeSeconds: r.elapsedMs / 1000,
        hasAward: state.awards.includes(r.attemptId),
        retentionExpiresAtMs: meta.retentionExpiresAtMs,
      }));
      await deps.materialize({
        eventMeta: meta,
        records,
        initializeEmptyShards: false,
        publishMetadata: true,
      });
      save('publish', state.cursor + records.length);
      return;
    }
    if (state.cursor < deps.shards) {
      await deps.metadata(state.cursor, meta);
      save(state.phase, state.cursor + 1);
      return;
    }
    await deps.markMaterialized(eventId, meta.participantCount);
    this.db.transactionSync(() => {
      const privacy = new CoordinatorPrivacyStore(this.db).mergePrivacyState({
        eventId,
        authoritative: null,
        suppressedAttemptIds: [],
        deletedCustomerIds: [],
        updatedAtMs: first.persistedCloseAtMs,
        retentionExpiresAtMs: meta.retentionExpiresAtMs,
        publishedAtMs: first.persistedCloseAtMs,
        publishedStatus: meta.eventStatus,
        publicationVersion: version,
      });
      save('done', 0);
      this.db.exec(
        "UPDATE settlement_archive_job SET state=json_set(state,'$.publishedAtMs',?,'$.eventStatus',?) WHERE event=?",
        first.persistedCloseAtMs,
        privacy.publishedEvents[eventId]?.eventStatus ?? meta.eventStatus,
        eventId
      );
      // The signed R2 archive remains the recovery source.
      this.db.exec(
        'DROP TABLE IF EXISTS archive_exclusions; DROP TABLE IF EXISTS archive_best; DROP TABLE IF EXISTS archive_candidates; DROP TABLE IF EXISTS archive_rank_anchors; DELETE FROM settlement_archive_seals; DELETE FROM settlement_archive_metadata;'
      );
    });
  }
}
