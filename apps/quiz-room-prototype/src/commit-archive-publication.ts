import { archivePublicationReceiptSchema } from './schemas/archive-publication-receipt';

export async function commitArchivePublication(
  rpc: (name: string, body: Record<string, unknown>) => Promise<unknown>,
  eventId: string,
  version: string,
  revision: number
) {
  const response = await rpc('commit_quiz_archive_publication_v3', {
    p_event_id: eventId,
    p_publication_version: version,
    p_applied_revision: revision,
  });
  const parsed = archivePublicationReceiptSchema.safeParse(response);
  if (!parsed.success) throw new Error('Invalid archive publication receipt');
  const receipt = parsed.data;
  if (
    receipt.eventId !== eventId ||
    receipt.publicationVersion !== version ||
    (receipt.committed
      ? receipt.revision !== revision
      : receipt.revision <= revision)
  )
    throw new Error('Invalid archive publication receipt');
  return receipt;
}
