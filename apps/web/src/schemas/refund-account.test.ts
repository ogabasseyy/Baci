import { expect, it } from 'vitest';
import {
  commissionDestinationRow,
  payoutAccountInput,
  refundAccountRow,
} from './refund-account';

it('keeps payout enrollment strict and preserves leading zeroes', () => {
  const input = { action: 'payout', account: '0123456789' };
  expect(payoutAccountInput.parse(input)).toEqual(input);
  expect(
    payoutAccountInput.safeParse({ ...input, bank: 'other' }).success
  ).toBe(false);
  expect(
    payoutAccountInput.safeParse({ ...input, account: '012345678x' }).success
  ).toBe(false);
});

it('rejects unknown states, long account tails and nonboolean readiness', () => {
  expect(
    refundAccountRow.safeParse({ result: { state: 'verified', tail: '123' } })
      .success
  ).toBe(true);
  expect(
    refundAccountRow.safeParse({ result: { state: 'other' } }).success
  ).toBe(false);
  expect(
    refundAccountRow.safeParse({ result: { state: 'verified', tail: '1234' } })
      .success
  ).toBe(false);
  expect(
    commissionDestinationRow.safeParse({ result: { ready: 'false' } }).success
  ).toBe(false);
});
