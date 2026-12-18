import type { readArchiveActivationPrivacy } from './archive-activation-privacy';
import { CoordinatorPrivacyStore } from './coordinator-privacy-store';
import type { PublishedShardEventMetadata } from './result-shard';
import type { RoomStorageBackend } from './sqlite-adapter';

type ArchivePrivacyPage = Awaited<
  ReturnType<typeof readArchiveActivationPrivacy>
>;

export function persistArchiveActivationPage(
  db: RoomStorageBackend,
  page: ArchivePrivacyPage | null,
  meta: PublishedShardEventMetadata,
  version: string,
  checkpoint: (nextCursor: string | null) => boolean
) {
  db.transactionSync(() => {
    const complete = checkpoint(page?.nextCursor ?? null);
    const status = applyPrivacyPage(db, page, meta, version, complete);
    if (complete) recordArchivePublication(db, meta, status);
  });
}

function applyPrivacyPage(
  db: RoomStorageBackend,
  page: ArchivePrivacyPage | null,
  meta: PublishedShardEventMetadata,
  version: string,
  complete: boolean
) {
  const privacy = new CoordinatorPrivacyStore(db).mergePrivacyState({
    eventId: meta.eventId,
    authoritative: null,
    archiveBlockedAttemptIds: page?.blockedAttemptIds,
    archiveBlockedCustomerIds: page?.blockedCustomerIds,
    suppressedAttemptIds: page?.suppressedAttemptIds ?? [],
    deletedCustomerIds: page?.deletedCustomerIds ?? [],
    updatedAtMs: meta.publishedAtMs,
    retentionExpiresAtMs: meta.retentionExpiresAtMs,
    ...(complete && {
      publishedAtMs: meta.publishedAtMs,
      publishedStatus: meta.eventStatus,
      publicationVersion: version,
    }),
  });
  return privacy.publishedEvents[meta.eventId]?.eventStatus ?? meta.eventStatus;
}

function recordArchivePublication(
  db: RoomStorageBackend,
  meta: PublishedShardEventMetadata,
  status: PublishedShardEventMetadata['eventStatus']
) {
  db.exec(
    "UPDATE settlement_archive_job SET state=json_set(state,'$.publishedAtMs',?,'$.eventStatus',?,'$.participantCount',?) WHERE event=?",
    meta.publishedAtMs,
    status,
    status === 'cancelled' ? 0 : meta.participantCount,
    meta.eventId
  );
  // The signed R2 archive remains the recovery source.
  db.exec(
    'DROP TABLE IF EXISTS archive_exclusions; DROP TABLE IF EXISTS archive_best; DROP TABLE IF EXISTS archive_candidates; DROP TABLE IF EXISTS archive_rank_anchors; DELETE FROM settlement_archive_seals; DELETE FROM settlement_archive_metadata;'
  );
}
