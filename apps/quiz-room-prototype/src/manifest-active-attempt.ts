import { QuizRoomError } from './contracts';
import type { QuizControlStateStore } from './control-state';
import type { PublishedShardEventMetadata } from './result-shard';
import type { RoomStorageBackend } from './sqlite-adapter';

export function recoverManifestActiveAttempt(
  storage: RoomStorageBackend,
  control: QuizControlStateStore,
  reader: {
    eventId: string;
    userId: string;
    customerId: string;
    merchantId: string;
  },
  nowMs = Date.now()
) {
  const row = storage.exec<{ metadata_json: string }>(
    'SELECT metadata_json FROM shard_published_events WHERE event_id = ?',
    reader.eventId
  ).rows[0];
  const committed = control.getPublishedEvent(reader.eventId);
  if (!row && committed?.publicationVersion) {
    return {
      availability:
        committed.eventStatus === 'cancelled' ? 'cancelled' : 'unavailable',
      eventEndsAt: new Date(committed.publishedAtMs).toISOString(),
      serverNow: new Date(nowMs).toISOString(),
    };
  }
  if (!row)
    throw new QuizRoomError(
      'QUIZ_MANIFEST_RESULTS_PENDING',
      'Quiz result recovery is pending',
      503
    );

  const event = JSON.parse(row.metadata_json) as PublishedShardEventMetadata;
  const timing = {
    eventEndsAt: new Date(event.endsAtMs).toISOString(),
    serverNow: new Date(nowMs).toISOString(),
  };
  if (
    !event.publicationVersion ||
    event.mode !== 'live' ||
    event.merchantId !== reader.merchantId ||
    control.isCustomerDeleted(reader.customerId) ||
    nowMs >= event.retentionExpiresAtMs
  )
    return { availability: 'unavailable', ...timing };

  const cancelled =
    control.isEventCancelled(reader.eventId) ||
    event.eventStatus === 'cancelled';
  if (
    cancelled &&
    committed?.eventStatus === 'cancelled' &&
    committed.publicationVersion === event.publicationVersion
  ) {
    return { availability: 'cancelled', ...timing };
  }

  if (
    cancelled ||
    committed?.publicationVersion !== event.publicationVersion ||
    committed.eventStatus !== 'completed'
  )
    throw new QuizRoomError(
      'QUIZ_MANIFEST_RESULTS_PENDING',
      'Quiz result recovery is pending',
      503
    );

  const attempt = storage
    .exec<{ attempt_id: string; submitted_at_ms: number }>(
      'SELECT attempt_id,submitted_at_ms FROM shard_results WHERE event_id=? AND user_id=? AND customer_id=? AND publication_version=? AND retention_expires_at_ms>? ORDER BY rank',
      reader.eventId,
      reader.userId,
      reader.customerId,
      event.publicationVersion,
      nowMs
    )
    .rows.find(
      ({ attempt_id }) =>
        !control.isArchivedResultExcluded(
          reader.eventId,
          attempt_id,
          reader.customerId
        )
    );
  if (
    !attempt ||
    control.isAttemptBlocked(
      reader.eventId,
      attempt.attempt_id,
      reader.customerId
    ) ||
    control.isAttemptDisqualified(attempt.attempt_id)
  )
    return { availability: 'unavailable', ...timing };

  return {
    availability: 'pending_results',
    ...timing,
    attemptId: attempt.attempt_id,
    submittedAt: new Date(attempt.submitted_at_ms).toISOString(),
  };
}
