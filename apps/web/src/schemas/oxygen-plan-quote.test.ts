import { expect, it } from 'vitest';
import { testBookingHomeAddress } from '@/lib/payments/oxygen/booking-home-address.test-support';
import { oxygenPlanQuoteSchema } from './oxygen-plan-quote';

const id = '60000000-0000-4000-8000-000000000001';
const quote = {
  workflowId: id,
  idempotencyKey: id,
  equityPercentage: 25,
  tenure: 3,
};

it('accepts a complete address and leaves conditional presence to server preflight', () => {
  expect(oxygenPlanQuoteSchema.parse(quote)).toEqual(quote);
  expect(
    oxygenPlanQuoteSchema.parse({
      ...quote,
      homeAddress: testBookingHomeAddress,
    }).homeAddress
  ).toEqual(testBookingHomeAddress);
});

it('rejects an incomplete address before quote preflight', () => {
  expect(
    oxygenPlanQuoteSchema.safeParse({
      ...quote,
      homeAddress: { ...testBookingHomeAddress, lga: ' ' },
    }).success
  ).toBe(false);
});
