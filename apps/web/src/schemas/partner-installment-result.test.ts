import { expect, it } from 'vitest';
import { partnerInstallmentResultSchema as schema } from './partner-installment-result';

const created = {
  outcome: 'created',
  reference: 'ref',
  wallet_id: 'wallet',
  expiry_minutes: 1,
};
const account = {
  account_number: '1234567890',
  expires_at: '2026-12-20T10:00:00Z',
};
it('validates the reservation before contacting the provider', () => {
  expect(schema.parse(created)).toEqual(created);
  for (const fields of [
    { reference: '' },
    { wallet_id: '' },
    { expiry_minutes: 0 },
    { expiry_minutes: 1.5 },
  ]) {
    expect(schema.safeParse({ ...created, ...fields }).success).toBe(false);
  }
});
it.each([
  null,
  undefined,
  '  ',
])('provides display labels for missing names (%s)', (name) => {
  expect(
    schema.parse({
      outcome: 'active',
      account: { ...account, account_name: name, bank_name: name },
    })
  ).toEqual({
    outcome: 'active',
    account: {
      ...account,
      account_name: 'Account',
      bank_name: 'Bank transfer',
    },
  });
});
it('preserves names and validates account details', () => {
  const active = {
    outcome: 'active',
    account: { ...account, account_name: 'Fixture', bank_name: 'Test Bank' },
  };
  expect(schema.parse(active)).toEqual(active);
  for (const fields of [
    { account_number: 'abc' },
    { account_number: '12345' },
    { account_number: '1'.repeat(21) },
    { expires_at: 'invalid' },
    { bank_name: 123 },
  ]) {
    expect(
      schema.safeParse({ ...active, account: { ...account, ...fields } })
        .success
    ).toBe(false);
  }
});
it('recognizes only supported status outcomes', () => {
  for (const outcome of [
    'pending',
    'received',
    'paid',
    'review',
    'not_found',
    'conflict',
    'closed',
    'expired',
    'amount_exceeds_balance',
    'in_progress',
  ]) {
    expect(schema.parse({ outcome })).toEqual({ outcome });
  }
  expect(schema.safeParse({ outcome: 'unknown' }).success).toBe(false);
});
