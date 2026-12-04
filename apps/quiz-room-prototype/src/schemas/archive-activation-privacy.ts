import { z } from 'zod';

export const ARCHIVE_ACTIVATION_PRIVACY_PAGE_SIZE = 500;

const keyId = z.uuid();
const pageIds = z.array(keyId).max(ARCHIVE_ACTIVATION_PRIVACY_PAGE_SIZE);
const cursor = z.templateLiteral([
  z.enum(['deletedCustomer', 'suppressedAttempt']),
  ':',
  keyId,
]);

export const archiveActivationPrivacyPageSchema = z
  .object({
    deletedCustomerIds: pageIds,
    suppressedAttemptIds: pageIds,
    nextCursor: cursor.nullable(),
  })
  .refine(
    ({ deletedCustomerIds, suppressedAttemptIds }) =>
      deletedCustomerIds.length + suppressedAttemptIds.length <=
      ARCHIVE_ACTIVATION_PRIVACY_PAGE_SIZE
  );
