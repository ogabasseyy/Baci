import { CoordinatorPrivacyStore } from './coordinator-privacy-store';
import type { PublishedShardEventMetadata } from './result-shard';
import {
  ARCHIVE_ACTIVATION_PRIVACY_PAGE_SIZE,
  archiveActivationPrivacyPageSchema,
} from './schemas/archive-activation-privacy';
import type { RoomStorageBackend } from './sqlite-adapter';

export async function readArchiveActivationPrivacy(
  rpc: (name: string, body: Record<string, unknown>) => Promise<unknown>,
  eventId: string,
  version: string,
  after: string | undefined
) {
  const result = await rpc('read_quiz_archive_activation_privacy_v3', {
    p_event_id: eventId,
    p_publication_version: version,
    p_after_key: after ?? null,
    p_limit: ARCHIVE_ACTIVATION_PRIVACY_PAGE_SIZE,
  });
  const page = archiveActivationPrivacyPageSchema.safeParse(result);
  if (
    !page.success ||
    (page.data.nextCursor !== null && page.data.nextCursor <= (after ?? ''))
  )
    throw new Error('Invalid archive activation privacy page');
  return page.data;
}

export const emptyPrivacyPage = {
  deletedCustomerIds: [],
  suppressedAttemptIds: [],
  nextCursor: null,
};

export function applyArchiveActivationPrivacy(
  db: RoomStorageBackend,
  page: Awaited<ReturnType<typeof readArchiveActivationPrivacy>>,
  meta: PublishedShardEventMetadata,
  publishedAtMs: number,
  version: string
) {
  const privacy = new CoordinatorPrivacyStore(db).mergePrivacyState({
    eventId: meta.eventId,
    authoritative: null,
    suppressedAttemptIds: page.suppressedAttemptIds,
    deletedCustomerIds: page.deletedCustomerIds,
    updatedAtMs: publishedAtMs,
    retentionExpiresAtMs: meta.retentionExpiresAtMs,
    ...(page.nextCursor === null && {
      publishedAtMs,
      publishedStatus: meta.eventStatus,
      publicationVersion: version,
    }),
  });
  return privacy.publishedEvents[meta.eventId]?.eventStatus ?? meta.eventStatus;
}

export function recordArchivePublication(
  db: RoomStorageBackend,
  meta: PublishedShardEventMetadata,
  status: PublishedShardEventMetadata['eventStatus']
) {
  db.exec(
    "UPDATE settlement_archive_job SET state=json_set(state,'$.publishedAtMs',?,'$.eventStatus',?) WHERE event=?",
    meta.publishedAtMs,
    status,
    meta.eventId
  );
  // The signed R2 archive remains the recovery source.
  db.exec(
    'DROP TABLE IF EXISTS archive_exclusions; DROP TABLE IF EXISTS archive_best; DROP TABLE IF EXISTS archive_candidates; DROP TABLE IF EXISTS archive_rank_anchors; DELETE FROM settlement_archive_seals; DELETE FROM settlement_archive_metadata;'
  );
}
