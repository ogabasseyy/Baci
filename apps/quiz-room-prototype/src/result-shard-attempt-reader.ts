import {
  type QuizAttemptResultResponse,
  type QuizPrizeClaim,
  type QuizResultClaim,
  QuizRoomError,
} from './contracts';
import type { QuizControlStateStore } from './control-state';
import { recoverManifestActiveAttempt } from './manifest-active-attempt';
import type {
  PublishedShardEventMetadata,
  ResultShardHooks,
  ShardEventRow,
  ShardResultRow,
} from './result-shard';
import type { ResultShardPersistence } from './result-shard-persistence';
import type { RoomStorageBackend } from './sqlite-adapter';

export class ResultShardAttemptReader {
  private originCalls = 0;

  constructor(
    private readonly storage: RoomStorageBackend,
    private readonly persistence: ResultShardPersistence,
    private readonly controlState: QuizControlStateStore,
    private readonly hooks: ResultShardHooks
  ) {}

  getOriginCallCount(): number {
    return this.originCalls;
  }

  resetOriginCallCount(): void {
    this.originCalls = 0;
  }

  /**
   * Handles `GET /api/quiz/attempts/:attemptId/result` authenticated by bearer JWT.
   * Does NOT require a play ticket or original deviceHash.
   * Zero origin/PostgREST calls for ordinary non-winner viewers (`hasAward === false`).
   */
  getEventIdForAttempt(
    attemptId: string,
    reader?: { callerUserId: string; expectedEventId?: string }
  ): string | null {
    this.persistence.ensureSchemaSync();
    const row = this.storage.exec<Pick<ShardResultRow, 'event_id' | 'user_id'>>(
      `SELECT event_id, user_id FROM shard_results WHERE attempt_id = ?`,
      attemptId
    ).rows[0];
    if (
      !row ||
      (reader && row.user_id !== reader.callerUserId) ||
      (reader?.expectedEventId && row.event_id !== reader.expectedEventId)
    ) {
      return null;
    }
    return row.event_id;
  }

  hasCurrentPublicationMarker(eventId: string): boolean {
    const committed = this.controlState.getPublishedEvent(eventId);
    if (!committed) return false;
    const stagedVersion = this.persistence.getStoredPublicationVersion(eventId);
    return !stagedVersion || committed.publicationVersion === stagedVersion;
  }

  recoverManifestAttempt(
    reader: Parameters<typeof recoverManifestActiveAttempt>[2]
  ) {
    this.persistence.ensureSchemaSync();
    return recoverManifestActiveAttempt(
      this.storage,
      this.controlState,
      reader
    );
  }

  async getAttemptResult(
    params: {
      attemptId: string;
      callerUserId: string;
      expectedEventId?: string;
      nowMs?: number;
      authorizationHeader?: string;
      pendingEventEndsAtMs?: number | null;
      manifestFallback?: boolean;
    },
    includeAward = true
  ): Promise<QuizAttemptResultResponse> {
    this.persistence.ensureSchemaSync();
    const nowMs = params.nowMs ?? Date.now();

    const row = this.storage.exec<ShardResultRow>(
      `SELECT * FROM shard_results WHERE attempt_id = ?`,
      params.attemptId
    ).rows[0];

    if (!row) {
      if (
        includeAward &&
        !params.manifestFallback &&
        this.hooks.recoverExpiredResultFromOrigin
      ) {
        this.originCalls += 1;
        return this.hooks.recoverExpiredResultFromOrigin({
          attemptId: params.attemptId,
          userId: params.callerUserId,
          authorizationHeader: params.authorizationHeader,
        });
      }
      if (params.pendingEventEndsAtMs !== undefined) {
        return {
          attemptId: params.attemptId,
          availability: 'pending',
          availableAt:
            params.pendingEventEndsAtMs !== null
              ? new Date(params.pendingEventEndsAtMs).toISOString()
              : null,
        };
      }
      return {
        attemptId: params.attemptId,
        availability: 'unavailable',
        reason: 'not_found',
      };
    }

    if (
      row.user_id !== params.callerUserId ||
      (params.expectedEventId && row.event_id !== params.expectedEventId) ||
      (params.manifestFallback &&
        (!row.publication_version || row.has_award === 1)) ||
      this.controlState.isCustomerDeleted(row.customer_id) ||
      (row.publication_version &&
        this.controlState.isArchivedResultExcluded(
          row.event_id,
          row.attempt_id,
          row.customer_id
        ))
    ) {
      return {
        attemptId: params.attemptId,
        availability: 'unavailable',
        reason: 'not_found',
      };
    }

    const eventRow = this.storage.exec<ShardEventRow>(
      `SELECT event_id, metadata_json FROM shard_published_events WHERE event_id = ?`,
      row.event_id
    ).rows[0];
    const eventMeta = eventRow
      ? (JSON.parse(eventRow.metadata_json) as PublishedShardEventMetadata)
      : null;

    if (
      this.controlState.isEventCancelled(row.event_id) ||
      eventMeta?.eventStatus === 'cancelled'
    ) {
      return {
        attemptId: row.attempt_id,
        availability: 'unavailable',
        reason: 'event_cancelled',
      };
    }

    if (this.controlState.isTesterRevoked(row.event_id, params.callerUserId)) {
      return {
        attemptId: row.attempt_id,
        availability: 'unavailable',
        reason: 'tester_revoked',
      };
    }

    if (
      this.controlState.isAttemptBlocked(
        row.event_id,
        row.attempt_id,
        row.customer_id
      ) ||
      this.controlState.isAttemptDisqualified(row.attempt_id)
    ) {
      return {
        attemptId: row.attempt_id,
        availability: 'unavailable',
      };
    }

    const committed = this.controlState.getPublishedEvent(row.event_id);
    if (committed && committed.eventStatus !== 'completed') {
      return {
        attemptId: row.attempt_id,
        availability: 'unavailable',
        reason: 'event_cancelled',
      };
    }

    if (
      !eventMeta ||
      !committed ||
      committed.publicationVersion !== eventMeta.publicationVersion
    ) {
      return {
        attemptId: row.attempt_id,
        availability: 'pending',
        availableAt:
          params.pendingEventEndsAtMs !== undefined &&
          params.pendingEventEndsAtMs !== null
            ? new Date(params.pendingEventEndsAtMs).toISOString()
            : null,
      };
    }

    if ((row.publication_version ?? undefined) !== eventMeta.publicationVersion)
      return {
        attemptId: row.attempt_id,
        availability: 'unavailable',
        reason: 'not_found',
      };
    if (
      nowMs >= row.retention_expires_at_ms ||
      (typeof eventMeta.retentionExpiresAtMs === 'number' &&
        Number.isFinite(eventMeta.retentionExpiresAtMs) &&
        nowMs >= eventMeta.retentionExpiresAtMs)
    ) {
      this.persistence.purgeEventData(row.event_id);
      if (params.manifestFallback || !includeAward)
        return {
          attemptId: params.attemptId,
          availability: 'unavailable',
          reason: 'not_found',
        };
      if (this.hooks.recoverExpiredResultFromOrigin) {
        this.originCalls += 1;
        return this.hooks.recoverExpiredResultFromOrigin({
          attemptId: row.attempt_id,
          userId: params.callerUserId,
          authorizationHeader: params.authorizationHeader,
        });
      }
      throw new QuizRoomError('QZ004', 'quiz_attempt_not_found', 404);
    }

    let claim: QuizResultClaim | undefined;
    let prizeClaim: QuizPrizeClaim | undefined;
    if (includeAward && row.has_award === 1) {
      if (!this.hooks.fetchWinnerAwardFromOrigin) {
        throw new QuizRoomError(
          'QUIZ_WINNER_ORIGIN_REQUIRED',
          'Winner award lookup requires authenticated origin fetcher',
          503
        );
      }
      this.originCalls += 1;
      const originAward = await this.hooks.fetchWinnerAwardFromOrigin({
        attemptId: row.attempt_id,
        eventId: row.event_id,
        userId: params.callerUserId,
        authorizationHeader: params.authorizationHeader,
      });
      claim = originAward.claim;
      prizeClaim = originAward.prizeClaim;
    }

    return {
      attemptId: row.attempt_id,
      availability: 'final',
      availableAt: new Date(eventMeta.publishedAtMs).toISOString(),
      score: row.score,
      rank: row.rank,
      totalQuestions: row.total_questions,
      ...(claim ? { claim } : {}),
      ...(prizeClaim ? { prizeClaim } : {}),
    };
  }
}
