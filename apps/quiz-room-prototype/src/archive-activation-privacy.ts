import {
  ARCHIVE_ACTIVATION_PRIVACY_PAGE_SIZE,
  archiveActivationPrivacyPageSchema,
} from './schemas/archive-activation-privacy';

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
