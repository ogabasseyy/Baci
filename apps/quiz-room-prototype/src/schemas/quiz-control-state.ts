import { z } from 'zod';

const ordinal = z.int().nonnegative();
const identifiers = z.array(z.string());

export const quizControlStateSchema = z.looseObject({
  version: ordinal,
  updatedAtMs: ordinal,
  sourceConfirmedAtMs: ordinal.optional(),
  admissionAgeBlockedCustomerIds: identifiers.optional(),
  admissionEmailRevisionByCustomer: z.record(z.string(), ordinal).optional(),
  sourceControlRequired: z.boolean().optional(),
  admissionClosed: z.boolean().optional(),
  privacyRevision: ordinal.optional(),
  archiveModeration: z
    .looseObject({
      eventId: z.string().min(1),
      revision: ordinal,
      blockedAttemptIds: identifiers,
      blockedCustomerIds: identifiers,
    })
    .optional(),
  cancelledEvents: z.record(
    z.string(),
    z.looseObject({ cancelledAtMs: ordinal, reason: z.string().optional() })
  ),
  blockedAttemptIds: identifiers,
  blockedCustomerKeys: identifiers,
  revokedTesterKeys: identifiers,
  disqualifiedAttemptIds: identifiers,
  suppressedAttemptIds: identifiers,
  deletedCustomerIds: identifiers,
  publishedEvents: z.record(
    z.string(),
    z.looseObject({
      publishedAtMs: ordinal,
      eventStatus: z.enum(['completed', 'cancelled']),
      manifestChecksumSha256: z.string().optional(),
      publicationVersion: z.string().optional(),
    })
  ),
});
