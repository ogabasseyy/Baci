import {
  type BillingCounters,
  createEmptyBillingCounters,
  type QuizAttemptResultResponse,
  type QuizLeaderboardApiResponse,
  type QuizMode,
  type QuizPrivateResultRecord,
  type QuizPrizeClaim,
  type QuizResultClaim,
  QuizRoomError,
} from './contracts';
import { QuizControlStateStore } from './control-state';
import { computeShardHashUint32 } from './crypto';
import { readResultShardLeaderboard } from './read-result-shard-leaderboard';
import { ResultShardAttemptReader } from './result-shard-attempt-reader';
import { ResultShardPersistence } from './result-shard-persistence';
import type { RoomStorageBackend, SqlRow } from './sqlite-adapter';

export interface PublishedShardEventMetadata {
  publicationVersion?: string;
  eventId: string;
  merchantId: string;
  mode: QuizMode;
  eventStatus: 'completed' | 'cancelled';
  publishedAtMs: number;
  endsAtMs: number;
  participantCount: number;
  top100: readonly {
    attemptId: string;
    customerId: string;
    userId: string;
    leaderboardUsername: string;
    rank: number;
    score: number;
    status: string;
    submittedAtMs: number | null;
    totalTimeSeconds: number | null;
  }[];
  retentionExpiresAtMs: number;
}

export interface OriginWinnerAwardPayload {
  claim?: QuizResultClaim;
  prizeClaim?: QuizPrizeClaim;
}

export interface ResultShardHooks {
  /**
   * Called ONLY when `hasAward === true` on `GET /api/quiz/attempts/:attemptId/result`
   * (including post-checkout focus refreshes) so `claim` and `prizeClaim` stay
   * authoritative on the origin database. Never called for ordinary non-winner reads.
   */
  fetchWinnerAwardFromOrigin?: (params: {
    attemptId: string;
    eventId: string;
    userId: string;
    authorizationHeader?: string;
  }) => Promise<OriginWinnerAwardPayload>;
  /**
   * Optional origin recovery path if a returning player reads a result after
   * the edge shard retention period has expired.
   */
  recoverExpiredResultFromOrigin?: (params: {
    attemptId: string;
    userId: string;
    authorizationHeader?: string;
  }) => Promise<QuizAttemptResultResponse>;
}

export interface ShardResultRow extends SqlRow {
  publication_version: string | null;
  event_id: string;
  attempt_id: string;
  merchant_id: string;
  user_id: string;
  customer_id: string;
  leaderboard_username: string;
  rank: number;
  score: number;
  total_questions: number;
  attempt_status: string;
  submitted_at_ms: number;
  total_time_seconds: number;
  has_award: number;
  retention_expires_at_ms: number;
}

export interface ShardEventRow extends SqlRow {
  event_id: string;
  metadata_json: string;
}

export async function computeResultShardIndex(
  eventId: string,
  userId: string,
  shardCount: number
): Promise<number> {
  if (!Number.isInteger(shardCount) || shardCount <= 0) {
    throw new QuizRoomError(
      'QUIZ_SHARD_COUNT_INVALID',
      'Shard count must be a positive integer',
      500
    );
  }
  const hash = await computeShardHashUint32(eventId, userId);
  return hash % shardCount;
}

/**
 * SQLite-backed private result shard serving both `GET /api/quiz/attempts/:attemptId/result`
 * and published `GET /api/quiz/leaderboard?eventId=...` for returning players routed by
 * `hash(eventId, userId) mod S`. Works with bearer JWT auth even after play-ticket expiry
 * or device switches, with zero PostgREST calls per ordinary viewer.
 */
export class ResultShardEngine {
  readonly shardIndex: number;
  private readonly storage: RoomStorageBackend;
  private readonly persistence: ResultShardPersistence;
  private readonly controlState: QuizControlStateStore;
  private readonly attemptReader: ResultShardAttemptReader;

  constructor(options: {
    shardIndex: number;
    storage: RoomStorageBackend;
    controlState?: QuizControlStateStore;
    hooks?: ResultShardHooks;
  }) {
    this.shardIndex = options.shardIndex;
    this.storage = options.storage;
    this.persistence = new ResultShardPersistence(options.storage);
    this.controlState = options.controlState ?? new QuizControlStateStore();
    this.attemptReader = new ResultShardAttemptReader(
      this.storage,
      this.persistence,
      this.controlState,
      options.hooks ?? {}
    );
  }

  getOriginCallCount(): number {
    return this.attemptReader.getOriginCallCount();
  }

  getBillingCounters(): BillingCounters {
    const sql = this.storage.getBillingTotals();
    return {
      ...createEmptyBillingCounters(),
      rowsRead: sql.rowsRead,
      rowsWritten: sql.rowsWritten,
    };
  }

  resetBillingCounters(): void {
    this.storage.resetBillingTotals();
    this.attemptReader.resetOriginCallCount();
  }

  recordMaterializationProgress(
    eventId: string,
    nextOffset: number,
    completed: boolean,
    updatedAtMs = Date.now()
  ): void {
    this.persistence.ensureSchemaSync();
    this.persistence.recordMaterializationProgress(
      eventId,
      nextOffset,
      completed,
      updatedAtMs
    );
  }

  markEventMaterialized(eventId: string, completedAtMs = Date.now()): void {
    this.persistence.ensureSchemaSync();
    this.persistence.markEventMaterialized(eventId, completedAtMs);
  }

  isEventMaterialized(eventId: string): {
    materialized: boolean;
    nextOffset: number;
    publishedAtMs: number | null;
  } {
    this.persistence.ensureSchemaSync();
    return this.persistence.isEventMaterialized(eventId);
  }

  materializeResultsBatch(
    eventMeta: PublishedShardEventMetadata,
    records: readonly QuizPrivateResultRecord[],
    options: { publishMetadata?: boolean } = {}
  ): void {
    this.persistence.materializeResultsBatch(eventMeta, records, options);
  }

  getEventIdForAttempt(
    ...args: Parameters<ResultShardAttemptReader['getEventIdForAttempt']>
  ): string | null {
    return this.attemptReader.getEventIdForAttempt(...args);
  }

  hasCurrentPublicationMarker(eventId: string): boolean {
    return this.attemptReader.hasCurrentPublicationMarker(eventId);
  }

  recoverManifestAttempt(
    reader: Parameters<ResultShardAttemptReader['recoverManifestAttempt']>[0]
  ) {
    return this.attemptReader.recoverManifestAttempt(reader);
  }

  getAttemptResult(
    params: Parameters<ResultShardAttemptReader['getAttemptResult']>[0],
    includeAward = true
  ): Promise<QuizAttemptResultResponse> {
    return this.attemptReader.getAttemptResult(params, includeAward);
  }

  getPublishedLeaderboard(
    params: Parameters<typeof readResultShardLeaderboard>[3]
  ): Promise<QuizLeaderboardApiResponse> {
    return readResultShardLeaderboard(
      this.storage,
      this.persistence,
      this.controlState,
      params
    );
  }

  purgeEventData(eventId: string): void {
    this.persistence.ensureSchemaSync();
    this.persistence.purgeEventData(eventId);
  }

  purgeExpiredEvents(nowMs = Date.now()): {
    purgedEventIds: string[];
    nextRetentionMs: number | null;
  } {
    this.persistence.ensureSchemaSync();
    return this.persistence.purgeExpiredEvents(nowMs);
  }

  /**
   * Guarded cleanup: refuses to wipe shard data until all events on this shard
   * have passed `retention_expires_at_ms`.
   */
  deleteAllIfRetentionExpired(nowMs = Date.now()): void {
    this.persistence.ensureSchemaSync();
    const minRow = this.storage.exec<{ max_ret: number | null }>(
      `SELECT MAX(retention_expires_at_ms) AS max_ret FROM shard_results`
    ).rows[0];
    const maxRet = minRow?.max_ret;
    if (maxRet !== null && maxRet !== undefined && nowMs < maxRet) {
      throw new QuizRoomError(
        'QUIZ_SHARD_RETENTION_NOT_EXPIRED',
        `Cannot deleteAll() on shard ${this.shardIndex} before retention expires at ${maxRet}`,
        409
      );
    }
    this.persistence.deleteAll();
  }
}
