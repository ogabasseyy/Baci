import { z } from 'zod';

export const ARCHIVE_ACTIVATION_PRIVACY_PAGE_SIZE = 500;

const keyId = z.uuid();
const pageIds = z.array(keyId).max(ARCHIVE_ACTIVATION_PRIVACY_PAGE_SIZE);
const cursor = z.templateLiteral([
  z.enum([
    'blockedAttempt',
    'blockedCustomer',
    'deletedCustomer',
    'suppressedAttempt',
  ]),
  ':',
  keyId,
]);

export const archiveActivationPrivacyPageSchema = z
  .object({
    revision: z.int().min(0).max(2_147_483_647),
    blockedAttemptIds: pageIds,
    blockedCustomerIds: pageIds,
    deletedCustomerIds: pageIds,
    suppressedAttemptIds: pageIds,
    nextCursor: cursor.nullable(),
  })
  .refine(
    (page) =>
      page.blockedAttemptIds.length +
        page.blockedCustomerIds.length +
        page.deletedCustomerIds.length +
        page.suppressedAttemptIds.length <=
      ARCHIVE_ACTIVATION_PRIVACY_PAGE_SIZE
  );
