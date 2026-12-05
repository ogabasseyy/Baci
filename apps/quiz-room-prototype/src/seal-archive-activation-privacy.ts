import { archiveActivationPrivacySealSchema } from './schemas/archive-activation-privacy-seal';

export async function sealArchiveActivationPrivacy(
  rpc: (name: string, body: Record<string, unknown>) => Promise<unknown>,
  eventId: string,
  version: string,
  revision: number
) {
  const result = await rpc('seal_quiz_archive_activation_privacy_v3', {
    p_event_id: eventId,
    p_publication_version: version,
    p_applied_revision: revision,
  });
  const seal = archiveActivationPrivacySealSchema.safeParse(result);
  if (
    !seal.success ||
    (seal.data.sealed
      ? seal.data.revision !== revision
      : seal.data.revision <= revision)
  ) {
    throw new Error('Invalid archive activation privacy seal');
  }
  return seal.data;
}
