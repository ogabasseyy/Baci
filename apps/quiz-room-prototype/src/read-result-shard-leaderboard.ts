import {
  type QuizLeaderboardApiEntry,
  type QuizLeaderboardApiResponse,
  QuizRoomError,
} from './contracts';
import type { QuizControlStateStore } from './control-state';
import type {
  PublishedShardEventMetadata,
  ShardEventRow,
} from './result-shard';
import type { ResultShardPersistence } from './result-shard-persistence';
import type { RoomStorageBackend } from './sqlite-adapter';

/** Reads the published top 100 and the caller's rank without an origin round trip. */
export async function readResultShardLeaderboard(
  storage: RoomStorageBackend,
  persistence: ResultShardPersistence,
  controlState: QuizControlStateStore,
  params: {
    eventId: string;
    callerUserId: string;
    callerCustomerId?: string;
    callerMerchantId?: string;
    callerAuthorizedEventId?: string;
    nowMs?: number;
  }
): Promise<QuizLeaderboardApiResponse> {
  persistence.ensureSchemaSync();
  if (
    params.callerCustomerId &&
    controlState.isCustomerDeleted(params.callerCustomerId)
  ) {
    throw new QuizRoomError(
      'QUIZ_CUSTOMER_DELETED',
      'Customer account is no longer active',
      403
    );
  }
  if (controlState.isEventCancelled(params.eventId)) {
    return {
      status: 'unavailable',
      entries: [],
      currentPlayer: null,
      participantCount: null,
    };
  }

  const eventRow = storage.exec<ShardEventRow>(
    `SELECT event_id, metadata_json FROM shard_published_events WHERE event_id = ?`,
    params.eventId
  ).rows[0];
  if (!eventRow) {
    return {
      status: 'live_hidden',
      entries: [],
      currentPlayer: null,
      participantCount: null,
    };
  }

  const eventMeta = JSON.parse(
    eventRow.metadata_json
  ) as PublishedShardEventMetadata;

  const effectiveNowMs = params.nowMs ?? Date.now();
  if (
    typeof eventMeta.retentionExpiresAtMs === 'number' &&
    Number.isFinite(eventMeta.retentionExpiresAtMs) &&
    effectiveNowMs >= eventMeta.retentionExpiresAtMs
  ) {
    persistence.purgeEventData(params.eventId);
    return {
      status: 'unavailable',
      entries: [],
      currentPlayer: null,
      participantCount: null,
    };
  }

  if (
    params.callerMerchantId &&
    eventMeta.merchantId !== params.callerMerchantId
  ) {
    throw new QuizRoomError('QZ031', 'not_authorized', 403);
  }
  if (
    eventMeta.mode === 'test' &&
    (params.callerAuthorizedEventId !== params.eventId ||
      controlState.isTesterRevoked(params.eventId, params.callerUserId))
  ) {
    throw new QuizRoomError('QZ031', 'not_authorized', 403);
  }
  if (eventMeta.eventStatus === 'cancelled') {
    return {
      status: 'unavailable',
      entries: [],
      currentPlayer: null,
      participantCount: null,
    };
  }

  // Gate reads on the shared coordinator commit marker (also reflects live
  // regulatory readiness and post-publication revocations).
  const committed = controlState.getPublishedEvent(params.eventId);
  if (
    !committed ||
    committed.publicationVersion !== eventMeta.publicationVersion
  ) {
    return {
      status: 'live_hidden',
      entries: [],
      currentPlayer: null,
      participantCount: null,
    };
  }
  if (committed.eventStatus !== 'completed') {
    return {
      status: 'unavailable',
      entries: [],
      currentPlayer: null,
      participantCount: null,
    };
  }

  const isExcluded = (attemptId: string, customerId: string) =>
    controlState.isArchivedResultExcluded(
      params.eventId,
      attemptId,
      customerId
    ) ||
    controlState.isAttemptBlocked(params.eventId, attemptId, customerId) ||
    controlState.isAttemptDisqualified(attemptId);
  const callerRow = persistence.getCurrentPlayer(
    params.eventId,
    params.callerUserId,
    eventMeta.publicationVersion,
    eventMeta.publicationVersion
      ? (row) => !isExcluded(row.attempt_id, row.customer_id)
      : undefined
  );
  const resolvedCustomerId =
    callerRow?.customer_id ?? params.callerCustomerId ?? '';

  const entries: QuizLeaderboardApiEntry[] = [];
  let callerInTop = false;

  for (const item of eventMeta.top100) {
    if (
      eventMeta.publicationVersion &&
      isExcluded(item.attemptId, item.customerId)
    )
      continue;
    const displayName = await controlState.resolveDisplayName(
      params.eventId,
      item.attemptId,
      item.customerId,
      item.leaderboardUsername
    );
    const isCurrentCustomer =
      item.userId === params.callerUserId ||
      (resolvedCustomerId.length > 0 && item.customerId === resolvedCustomerId);
    if (isCurrentCustomer) callerInTop = true;

    entries.push({
      displayName,
      isCurrentCustomer,
      rank: item.rank,
      score: item.score,
      status: item.status,
      submittedAt:
        item.submittedAtMs !== null
          ? new Date(item.submittedAtMs).toISOString()
          : null,
      totalTimeSeconds: item.totalTimeSeconds,
    });
  }

  let currentPlayer: QuizLeaderboardApiEntry | null = null;
  if (!callerInTop && callerRow && callerRow.rank > 100) {
    const displayName = await controlState.resolveDisplayName(
      params.eventId,
      callerRow.attempt_id,
      callerRow.customer_id,
      callerRow.leaderboard_username
    );
    currentPlayer = {
      displayName,
      isCurrentCustomer: true,
      rank: callerRow.rank,
      score: callerRow.score,
      status: callerRow.attempt_status,
      submittedAt: new Date(callerRow.submitted_at_ms).toISOString(),
      totalTimeSeconds: callerRow.total_time_seconds,
    };
  }

  return {
    status: 'published',
    entries,
    currentPlayer,
    participantCount: eventMeta.participantCount,
  };
}
