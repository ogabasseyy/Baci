import { expect, it } from 'vitest';
import { santaReviewEntrySchema } from './santa-savings-review';

const row = {
  goal_id: '10000000-0000-4000-8000-000000000001',
  merchant_id: '10000000-0000-4000-8000-000000000002',
  customer_id: '10000000-0000-4000-8000-000000000003',
  device_name: 'QA phone',
  device_price: '1000',
  verified_amount: '950',
  letter: 'Dear Santa',
  good_deed: null,
  decision: 'approved',
  chatwoot_attempted_at: null,
};

it('normalizes the persisted numeric amounts and keeps optional fields nullable', () => {
  expect(santaReviewEntrySchema.parse(row)).toMatchObject({
    device_price: 1000,
    verified_amount: 950,
    good_deed: null,
  });
});

it.each([
  { decision: null },
  { verified_amount: 'unknown' },
  { goal_id: 'invalid' },
  { letter: null },
])('rejects incomplete or malformed queue entries', (change) => {
  expect(santaReviewEntrySchema.safeParse({ ...row, ...change }).success).toBe(
    false
  );
});
