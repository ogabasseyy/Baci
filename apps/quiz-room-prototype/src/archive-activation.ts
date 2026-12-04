import type { PublishedShardEventMetadata } from './result-shard';

export class ArchiveWinnerIneligibleError extends Error {
  constructor() {
    super('Staged archive winner is no longer eligible');
  }
}

export async function commitArchiveActivation(
  rpc: (name: string, body: Record<string, unknown>) => Promise<unknown>,
  eventId: string,
  version: string
) {
  const decision = await rpc('activate_quiz_edge_archive_v3', {
    p_event_id: eventId,
    p_publication_version: version,
  });
  if (
    decision &&
    typeof decision === 'object' &&
    'archivePublicationVersion' in decision &&
    decision.archivePublicationVersion === version &&
    'archiveReadyForActivation' in decision &&
    decision.archiveReadyForActivation === false &&
    'archiveBlockedReason' in decision &&
    decision.archiveBlockedReason === 'winner_ineligible'
  )
    throw new ArchiveWinnerIneligibleError();
  if (
    !decision ||
    typeof decision !== 'object' ||
    !('archivePublicationVersion' in decision) ||
    decision.archivePublicationVersion !== version ||
    !('archiveReadyForActivation' in decision) ||
    decision.archiveReadyForActivation !== true
  )
    throw new Error('Archive publication is not ready for activation');
}

export async function markArchiveMaterialized(
  deps: {
    markMaterialized(eventId: string, participantCount: number): Promise<void>;
    rpc(name: string, body: Record<string, unknown>): Promise<unknown>;
  },
  meta: PublishedShardEventMetadata,
  version: string
) {
  await deps.markMaterialized(meta.eventId, meta.participantCount);
  if (meta.eventStatus !== 'completed') return false;
  await commitArchiveActivation(deps.rpc, meta.eventId, version);
  return true;
}
