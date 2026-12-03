export async function assertArchiveActivationReady(
  rpc: (name: string, body: Record<string, unknown>) => Promise<unknown>,
  eventId: string,
  version: string
) {
  const decision = await rpc('get_quiz_edge_reconciliation_status_v2', {
    p_event_id: eventId,
  });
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
