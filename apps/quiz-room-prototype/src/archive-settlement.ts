import { ArchiveExclusions } from './archive-exclusions';
import { type ArchiveCursor, readArchivePage } from './archive-page-reader';
import { ArchiveRanking } from './archive-ranking';
import { archiveResultMetadata } from './archive-result-metadata';
import type { QuizRoomSealManifest } from './contracts';
import { CoordinatorPrivacyStore } from './coordinator-privacy-store';
import { hmacSha256Base64Url } from './crypto';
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
  phase: 'exclusions' | 'load' | 'award' | 'publish' | 'metadata' | 'done';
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

function ids(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string'))
    throw new Error('Invalid settlement response');
  return value;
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
    const row = this.db.exec<{ state: string }>(
      'SELECT state FROM settlement_archive_job WHERE event=?',
      event.eventId
    ).rows[0];
    if (!row) return;
    const state = JSON.parse(row.state) as Step;
    if (state.phase === 'done') return;
    const version = event.manifestChecksumSha256;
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
        event.eventId,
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
    const rank = new ArchiveRanking(this.db);
    const exclusions = new ArchiveExclusions(this.db);
    if (state.phase === 'exclusions') {
      if (event.cancelled) {
        save('load', 0);
        return;
      }
      const result = await deps.rpc('read_quiz_edge_exclusions_v3', {
        p_event_id: event.eventId,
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
        event.eventId,
        room,
        state.part,
        deps
      );
      if (!rows.length) {
        save('load', state.cursor + 1);
        return;
      }
      const eligible = await exclusions.eligible(event.eventId, rows);
      this.db.transactionSync(() => {
        rank.add(eligible);
        if (next) save('load', state.cursor, state.awards, next);
        else save('load', state.cursor + 1);
      });
      return;
    }
    const first = sealFor(event.expectedRoomIds[0] ?? '');
    if (!first.archiveEvent) throw new Error('Missing archived event identity');
    if (state.phase === 'award') {
      if (event.cancelled || first.eventStatus === 'cancelled') {
        save('metadata', 0);
        return;
      }
      const page = rank.page(state.cursor, 501);
      const candidates = page
        .slice(0, 500)
        .map(({ attemptId, customerId, score, elapsedMs, submittedAtMs }) => ({
          attemptId,
          customerId,
          score,
          elapsedMs,
          submittedAtMs,
        }));
      const signature = await hmacSha256Base64Url(
        JSON.stringify([
          event.eventId,
          version,
          event.expectedRoomIds,
          state.cursor,
          page.length <= 500,
          candidates.map((c) => [
            c.attemptId,
            c.customerId,
            c.score,
            c.elapsedMs,
            c.submittedAtMs,
          ]),
        ]),
        deps.secret
      );
      const result = (await deps.rpc('settle_quiz_edge_candidates_v3', {
        p_event_id: event.eventId,
        p_publication_version: version,
        p_expected_room_ids: event.expectedRoomIds,
        p_cursor: state.cursor,
        p_exhausted: page.length <= 500,
        p_candidates: candidates,
        p_candidate_signature: signature,
      })) as {
        committed: boolean;
        excludedAttemptIds: unknown;
        nextCursor: number | null;
        awardAttemptIds: unknown;
      };
      const excluded = ids(result.excludedAttemptIds);
      this.db.transactionSync(() => {
        if (excluded.length) {
          rank.exclude(excluded);
          rank.prepare();
        }
        if (result.committed === true) {
          save('publish', 0, ids(result.awardAttemptIds));
          return;
        }
        if (
          !Number.isSafeInteger(result.nextCursor) ||
          result.nextCursor === null ||
          result.nextCursor < 0 ||
          (!excluded.length && result.nextCursor <= state.cursor)
        )
          throw new Error('Invalid candidate continuation');
        save('award', result.nextCursor);
      });
      return;
    }
    const meta = archiveResultMetadata(
      this.db,
      rank,
      first,
      version,
      event.endsAtMs,
      !!event.cancelled
    );
    if (state.phase === 'publish') {
      const page = rank.page(state.cursor, 64);
      if (!page.length) {
        save('metadata', 0);
        return;
      }
      const records = page.map((r) => ({
        eventId: event.eventId,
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
      save('metadata', state.cursor + 1);
      return;
    }
    await deps.markMaterialized(event.eventId, meta.participantCount);
    this.db.transactionSync(() => {
      const privacy = new CoordinatorPrivacyStore(this.db).mergePrivacyState({
        eventId: event.eventId,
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
        privacy.publishedEvents[event.eventId]?.eventStatus ?? meta.eventStatus,
        event.eventId
      );
      // The signed R2 archive remains the recovery source. Remove the transient
      // per-player staging data immediately after both result copies commit.
      this.db.exec(
        'DROP TABLE IF EXISTS archive_exclusions; DROP TABLE IF EXISTS archive_best; DROP TABLE IF EXISTS archive_candidates; DROP TABLE IF EXISTS archive_rank_anchors; DELETE FROM settlement_archive_seals; DELETE FROM settlement_archive_metadata;'
      );
    });
  }
}
