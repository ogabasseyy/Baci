import { advanceArchivePublication } from './advance-archive-publication';
import { settleArchiveCandidates } from './archive-candidates';
import { ArchiveExclusions } from './archive-exclusions';
import {
  type ArchiveCursor,
  readArchivePage,
  verifySignedRoomSeal,
} from './archive-page-reader';
import { ArchiveRanking } from './archive-ranking';
import {
  type ArchiveSealEvent,
  loadArchiveSeals,
} from './archive-seal-consistency';
import type { QuizRoomSealManifest } from './contracts';
import type { MaterializeShardsPayload } from './materialize-shards-validation';
import type { PublishedShardEventMetadata } from './result-shard';
import { archiveExclusionCapturePendingSchema } from './schemas/archive-exclusion-capture';
import type { RoomStorageBackend } from './sqlite-adapter';
export interface ArchiveEvent extends ArchiveSealEvent {
  endsAtMs: number;
  manifestChecksumSha256: string | null;
  allRoomsSealed: boolean;
  cancelled?: boolean;
}
export type ArchiveSettlementStep = {
  phase:
    | 'exclusions'
    | 'load'
    | 'award'
    | 'publish'
    | 'metadata'
    | 'activation_commit'
    | 'activation_privacy'
    | 'republish'
    | 'republish_metadata'
    | 'complete'
    | 'cancelled_receipts'
    | 'cancelled_metadata'
    | 'published'
    | 'done';
  version?: string;
  sealsValidated?: true;
  cursor: number;
  awards: string[];
  part?: ArchiveCursor;
  exclusionCursor?: string;
  needsRepublish?: boolean;
  privacyRevision?: number;
  participantCount?: number;
};
export interface ArchiveSettlementServices {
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
        "SELECT json_extract(state,'$.version') AS version FROM settlement_archive_job WHERE event=? AND json_extract(state,'$.phase') IN ('published','done')",
        event
      ).rows[0]?.version ?? null
    );
  }
  publishedEvent(eventId: string) {
    const row = this.db.exec<{ state: string }>(
      "SELECT state FROM settlement_archive_job WHERE event=? AND json_extract(state,'$.phase') IN ('published','done')",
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
  async advance(event: ArchiveEvent, deps: ArchiveSettlementServices) {
    if (!event.allRoomsSealed || !event.manifestChecksumSha256) return;
    const { eventId } = event;
    const row = this.db.exec<{ state: string }>(
      'SELECT state FROM settlement_archive_job WHERE event=?',
      eventId
    ).rows[0];
    if (!row) return;
    const state = JSON.parse(row.state) as ArchiveSettlementStep;
    if (state.phase === 'done') return;
    const version = event.manifestChecksumSha256;
    if (state.version && state.version !== version)
      throw new Error('Archive settlement publication version changed');
    const replaceState = (nextState: ArchiveSettlementStep) => {
      const updated = this.db.exec(
        'UPDATE settlement_archive_job SET state=? WHERE event=? AND state=? RETURNING id',
        JSON.stringify(nextState),
        eventId,
        row.state
      );
      // A stale step must roll back any writes in its checkpoint transaction.
      if (updated.rows.length !== 1)
        throw new Error('Archive settlement step changed');
    };
    if (state.phase === 'published') {
      const participantCount = state.participantCount;
      if (
        typeof participantCount !== 'number' ||
        !Number.isSafeInteger(participantCount) ||
        participantCount < 0
      )
        throw new Error('Invalid archive participant count');
      await deps.markMaterialized(eventId, participantCount);
      replaceState({ ...state, phase: 'done' });
      return;
    }
    const save = (
      phase: ArchiveSettlementStep['phase'],
      cursor: number,
      awards = state.awards,
      part?: ArchiveSettlementStep['part'],
      exclusionCursor?: string,
      needsRepublish = state.needsRepublish,
      privacyRevision = state.privacyRevision
    ) => {
      replaceState({
        phase,
        cursor,
        awards,
        version,
        sealsValidated: true,
        part,
        exclusionCursor,
        needsRepublish,
        privacyRevision,
      });
    };
    const activationAcknowledged =
      state.phase.startsWith('activation_') ||
      state.phase.startsWith('republish') ||
      state.phase === 'complete';
    const cancellationRequested = state.phase.startsWith('cancelled_')
      ? !state.sealsValidated
      : !activationAcknowledged &&
        (event.cancelled || event.sealMode === 'cancelled');
    const { first, sealFor, activatedPublicationVersion } =
      await loadArchiveSeals(
        this.db,
        event,
        !state.sealsValidated || !!cancellationRequested,
        deps.rpc
      );
    const rank = new ArchiveRanking(this.db);
    const exclusions = new ArchiveExclusions(this.db);
    if (cancellationRequested) {
      if (activatedPublicationVersion !== version) {
        save('cancelled_receipts', 0, []);
        return;
      }
      // Recover a lost activation reply without letting a stale cancellation
      // replace a committed award or bypass incomplete shard staging.
      if (state.phase === 'metadata' && state.cursor >= deps.shards) {
        save('activation_privacy', 0);
        return;
      }
      if (state.phase.startsWith('cancelled_'))
        throw new Error('Archive settlement conflicts with origin activation');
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
      // Source capture advances durably in PostgreSQL. Retry this first
      // request without exposing any unfrozen exclusions to ranking.
      if (archiveExclusionCapturePendingSchema.safeParse(result).success)
        return;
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
        }
        if (decision.awardAttemptIds)
          save('publish', 0, decision.awardAttemptIds);
        else save('award', 0);
      });
      return;
    }
    await advanceArchivePublication({
      db: this.db,
      rank,
      event,
      first,
      version,
      state,
      deps,
      checkpoint: (
        phase,
        cursor,
        exclusionCursor,
        needsRepublish,
        privacyRevision
      ) =>
        save(
          phase,
          cursor,
          state.awards,
          undefined,
          exclusionCursor,
          needsRepublish,
          privacyRevision
        ),
    });
  }
}
