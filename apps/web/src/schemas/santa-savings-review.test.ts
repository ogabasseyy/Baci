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

it('preserves fractional amounts from numeric and decimal text fields', () => {
  expect(
    santaReviewEntrySchema.parse({
      ...row,
      device_price: 1000.25,
      verified_amount: '950.24',
    })
  ).toMatchObject({ device_price: 1000.25, verified_amount: 950.24 });
});

it.each([
  null,
  true,
  false,
  '',
  ' \t',
  ' 950 ',
  '950\n',
  '0x10',
  '1e3',
  '950 NGN',
  'Infinity',
  Number.POSITIVE_INFINITY,
  '9'.repeat(400),
  -1,
])('rejects invalid persisted amounts (%s)', (value) => {
  expect(
    santaReviewEntrySchema.safeParse({ ...row, device_price: value }).success
  ).toBe(false);
  expect(
    santaReviewEntrySchema.safeParse({ ...row, verified_amount: value }).success
  ).toBe(false);
});

it('requires a positive persisted device price', () => {
  expect(
    santaReviewEntrySchema.safeParse({ ...row, device_price: '0.00' }).success
  ).toBe(false);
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
