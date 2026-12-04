import { ArchiveWinnerIneligibleError } from './archive-winner-ineligible-error';
import { archiveActivationRetryMsSchema } from './schemas/archive-activation-retry';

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
  ) {
    const retry = archiveActivationRetryMsSchema.safeParse(
      'archiveRetryAfterMs' in decision
        ? decision.archiveRetryAfterMs
        : undefined
    );
    throw new ArchiveWinnerIneligibleError(retry.data);
  }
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
