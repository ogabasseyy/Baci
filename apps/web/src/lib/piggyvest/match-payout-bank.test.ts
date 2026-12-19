import { expect, it } from 'vitest';
import { matchPayoutBank } from './match-payout-bank';

const verified = { code: '058', name: 'Guaranty Trust Bank' };
const alias = { code: '000013', name: 'GT Bank' };
it('returns the unique provider bank for a normalized name or verified alias', () => {
  const exact = { name: ' GUARANTY TRUST BANK ', code: '001' };
  expect(matchPayoutBank(verified, [exact])).toBe(exact);
  expect(matchPayoutBank(verified, [alias])).toBe(alias);
  expect(
    matchPayoutBank({ ...verified, code: 'other' }, [alias])
  ).toBeUndefined();
});
it('refuses conflicting names, duplicate codes and empty bank codes', () => {
  expect(matchPayoutBank(verified, [alias, verified])).toBeUndefined();
  expect(
    matchPayoutBank(verified, [alias, { ...alias, name: 'Other' }])
  ).toBeUndefined();
  expect(matchPayoutBank(verified, [{ ...alias, code: ' ' }])).toBeUndefined();
});
