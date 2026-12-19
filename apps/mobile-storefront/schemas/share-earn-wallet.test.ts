import { commissionResponse, refundAccountStatus } from './share-earn-wallet';

it('accepts an absent commission account and rejects negative or missing balances', () => {
  const account = {
    handle: null,
    pending: 0,
    held: 0,
    available: 5000,
    requested: 0,
    paid: 0,
  };
  expect(commissionResponse.parse(null)).toBeNull();
  expect(commissionResponse.parse(account)).toEqual(account);
  expect(commissionResponse.safeParse({ ...account, held: -1 }).success).toBe(
    false
  );
  expect(
    commissionResponse.safeParse({ ...account, paid: undefined }).success
  ).toBe(false);
});
it('checks optional bank details and payout readiness', () => {
  expect(refundAccountStatus.parse({ state: 'disabled' })).toEqual({
    state: 'disabled',
  });
  expect(
    refundAccountStatus.safeParse({ state: 'verified', payoutReady: 'false' })
      .success
  ).toBe(false);
  expect(
    refundAccountStatus.safeParse({
      state: 'available',
      banks: [{ name: 'Bank' }],
    }).success
  ).toBe(false);
});
