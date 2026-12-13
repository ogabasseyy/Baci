import { expect, it } from 'vitest';
import { emailCampaignBatchSchema } from './email-campaign-batch';

const recipient = { email: 'buyer@example.org', name: null };
const batch = {
  total: 500,
  remaining: 0,
  deferred: false,
  recipients: Array(500).fill(recipient),
};

it('accepts a full page and an empty deferred page', () => {
  expect(emailCampaignBatchSchema.parse(batch).recipients).toHaveLength(500);
  expect(
    emailCampaignBatchSchema.parse({ ...batch, deferred: true, recipients: [] })
      .deferred
  ).toBe(true);
});

it.each([
  { total: -1 },
  { total: 1.5 },
  { remaining: -1 },
  { remaining: 0.1 },
  { deferred: 'yes' },
  { recipients: [...batch.recipients, recipient] },
  { recipients: [{ ...recipient, email: '' }] },
  { recipients: [{ ...recipient, name: 0 }] },
])('rejects a malformed batch %#', (change) => {
  expect(
    emailCampaignBatchSchema.safeParse({ ...batch, ...change }).success
  ).toBe(false);
});
