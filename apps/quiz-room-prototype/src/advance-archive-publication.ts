import { commitArchiveActivation } from './archive-activation';
import { readArchiveActivationPrivacy } from './archive-activation-privacy';
import type { ArchiveRanking, RankedAttempt } from './archive-ranking';
import { archiveResultMetadata } from './archive-result-metadata';
import type {
  ArchiveEvent,
  ArchiveSettlementServices,
  ArchiveSettlementStep,
} from './archive-settlement';
import { commitArchivePublication } from './commit-archive-publication';
import type { QuizRoomSealManifest } from './contracts';
import { persistArchiveActivationPage } from './persist-archive-activation-page';
import type { PublishedShardEventMetadata } from './result-shard';
import { sealArchiveActivationPrivacy } from './seal-archive-activation-privacy';
import type { RoomStorageBackend } from './sqlite-adapter';

interface ArchivePublicationContext {
  db: RoomStorageBackend;
  rank: ArchiveRanking;
  event: ArchiveEvent;
  first: QuizRoomSealManifest;
  version: string;
  state: ArchiveSettlementStep;
  deps: ArchiveSettlementServices;
  checkpoint(
    phase: ArchiveSettlementStep['phase'],
    cursor: number,
    exclusionCursor?: string,
    needsRepublish?: boolean,
    privacyRevision?: number
  ): void;
}

export async function advanceArchivePublication({
  db,
  rank,
  event,
  first,
  version,
  state,
  deps,
  checkpoint,
}: ArchivePublicationContext) {
  const { eventId } = event;
  const { phase, cursor } = state;
  const meta = archiveResultMetadata(
    db,
    rank,
    first,
    version,
    event.endsAtMs,
    phase === 'cancelled_metadata'
  );
  if (phase === 'publish' || phase === 'republish') {
    const page = rank.page(cursor, 64);
    if (!page.length) {
      checkpoint(phase === 'publish' ? 'metadata' : 'republish_metadata', 0);
      return;
    }
    const records = archiveResultRecords(page, eventId, state.awards, meta);
    await deps.materialize({
      eventMeta: meta,
      records,
      initializeEmptyShards: false,
      publishMetadata: true,
    });
    checkpoint(phase, cursor + records.length);
    return;
  }

  if (phase === 'activation_privacy') {
    const page = await readArchiveActivationPrivacy(
      deps.rpc,
      eventId,
      version,
      state.exclusionCursor
    );
    if (
      state.exclusionCursor &&
      page.revision !== (state.privacyRevision ?? 0)
    ) {
      // A newer revision can insert keys before this cursor. Restart from the first key.
      checkpoint(phase, 0, undefined, state.needsRepublish, page.revision);
      return;
    }
    const identityAliases = await rank.prepareIdentityAliases(
      eventId,
      page.suppressedAttemptIds,
      page.deletedCustomerIds
    );
    persistArchiveActivationPage(db, page, meta, version, (nextCursor) => {
      const rankedNameChanged = rank.applyIdentityAliases(identityAliases);
      const rankChanged = rank.excludeModerated(
        page.blockedAttemptIds,
        page.blockedCustomerIds
      );
      const needsRepublish =
        state.needsRepublish || rankChanged || rankedNameChanged;
      if (nextCursor) {
        checkpoint(phase, 0, nextCursor, needsRepublish, page.revision);
      } else if (needsRepublish) {
        // Every shard keeps the same staged version. The coordinator's
        // publication marker remains absent until the corrected ranks and names are staged.
        db.exec(
          'DELETE FROM settlement_archive_metadata WHERE event=?',
          eventId
        );
        checkpoint('republish', 0, undefined, false, page.revision);
      } else {
        checkpoint('complete', 0, undefined, false, page.revision);
      }
      return false;
    });
    return;
  }

  const installPublication = () =>
    persistArchiveActivationPage(db, null, meta, version, () => {
      checkpoint('published', 0);
      return true;
    });

  if (phase === 'activation_commit') {
    const receipt = await commitArchivePublication(
      deps.rpc,
      eventId,
      version,
      state.privacyRevision ?? 0
    );
    if (receipt.committed) installPublication();
    else
      checkpoint('activation_privacy', 0, undefined, false, receipt.revision);
    return;
  }

  if (phase !== 'complete' && cursor < deps.shards) {
    await deps.metadata(cursor, meta);
    checkpoint(phase, cursor + 1);
    return;
  }

  if (phase === 'metadata' && meta.eventStatus === 'completed') {
    await commitArchiveActivation(deps.rpc, eventId, version);
    checkpoint('activation_privacy', 0);
    return;
  }

  if (meta.eventStatus === 'completed') {
    const seal = await sealArchiveActivationPrivacy(
      deps.rpc,
      eventId,
      version,
      state.privacyRevision ?? 0
    );
    checkpoint(
      seal.sealed ? 'activation_commit' : 'activation_privacy',
      0,
      undefined,
      false,
      seal.revision
    );
    return;
  }
  installPublication();
}

function archiveResultRecords(
  page: RankedAttempt[],
  eventId: string,
  awards: string[],
  meta: PublishedShardEventMetadata
) {
  return page.map((r) => ({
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
    hasAward: awards.includes(r.attemptId),
    retentionExpiresAtMs: meta.retentionExpiresAtMs,
  }));
}
