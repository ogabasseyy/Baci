import { describe, expect, it } from 'vitest';
import { archiveActivationPrivacyPageSchema } from './archive-activation-privacy';

const id = 'b8400000-0000-4000-8000-000000000001';
const terminal = {
  revision: 0,
  blockedAttemptIds: [],
  blockedCustomerIds: [],
  deletedCustomerIds: [],
  suppressedAttemptIds: [],
  nextCursor: null,
};

describe('archiveActivationPrivacyPageSchema', () => {
  it('accepts an empty terminal page', () => {
    expect(archiveActivationPrivacyPageSchema.parse(terminal)).toEqual(
      terminal
    );
  });

  it('accepts an event privacy continuation page', () => {
    const page = {
      ...terminal,
      suppressedAttemptIds: [id],
      nextCursor: `suppressedAttempt:${id}`,
    };
    expect(archiveActivationPrivacyPageSchema.parse(page)).toEqual(page);
  });

  it.each([
    ['missing revision', { revision: undefined }],
    ['negative revision', { revision: -1 }],
    ['malformed customer ID', { deletedCustomerIds: ['not-uuid'] }],
    ['malformed attempt ID', { suppressedAttemptIds: ['not-uuid'] }],
    ['unknown cursor kind', { nextCursor: `customer:${id}` }],
    ['malformed cursor ID', { nextCursor: 'deletedCustomer:not-uuid' }],
  ])('rejects %s', (_name, fields) => {
    expect(
      archiveActivationPrivacyPageSchema.safeParse({ ...terminal, ...fields })
        .success
    ).toBe(false);
  });

  it.each([
    [500, 0, true],
    [0, 500, true],
    [250, 250, true],
    [501, 0, false],
    [0, 501, false],
    [250, 251, false],
  ])('checks the page limit with %i deletions and %i suppressions', (deleted, suppressed, valid) => {
    const page = {
      ...terminal,
      deletedCustomerIds: Array(deleted).fill(id),
      suppressedAttemptIds: Array(suppressed).fill(id),
    };
    expect(archiveActivationPrivacyPageSchema.safeParse(page).success).toBe(
      valid
    );
  });
});
