import { expect, it } from 'vitest';
import { archivePublicationReceiptSchema } from './archive-publication-receipt';

const receipt = {
  eventId: '11111111-1111-4111-8111-111111111111',
  publicationVersion: 'a'.repeat(64),
  revision: 0,
  committed: true,
};

it('accepts a versioned nonnegative publication receipt', () => {
  expect(archivePublicationReceiptSchema.parse(receipt)).toEqual(receipt);
});

it.each([
  { ...receipt, publicationVersion: 'short' },
  { ...receipt, revision: -1 },
  { ...receipt, committed: 'true' },
  { ...receipt, eventId: '' },
])('rejects a malformed publication receipt %j', (response) => {
  expect(archivePublicationReceiptSchema.safeParse(response).success).toBe(
    false
  );
});
