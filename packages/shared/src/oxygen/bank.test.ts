import { expect, it } from 'vitest';
import { oxygenBankNameUpdate } from './bank';

it.each([
  'OKORO ADA CHI',
  ' Dr.  Ada   Okoro ',
  'ＡＤＡ OKORO',
  'Okoro, Ada',
])('matches normalized complete tokens in %s', (name) => {
  expect(oxygenBankNameUpdate('Ada', 'Okoro', name)).toBeNull();
});
it('preserves known surname-first order when correcting a partial name', () => {
  expect(oxygenBankNameUpdate('Ad', 'Okoro', 'OKORO ADA CHI')).toEqual({
    first_name: 'ADA',
    last_name: 'OKORO',
  });
});
it('does not reuse a single token for both names', () => {
  expect(oxygenBankNameUpdate('Ada', 'Ada', 'Ada Obi')).toEqual({
    first_name: 'Ada',
    last_name: 'Obi',
  });
});
it('proposes first and last tokens for a given-name-first account', () => {
  expect(oxygenBankNameUpdate('Ada', 'Okoro', 'ADA CHI OBI')).toEqual({
    first_name: 'ADA',
    last_name: 'OBI',
  });
});
it.each([
  '',
  'Ada',
  'Mr. Ada',
])('does not suggest incomplete details for %s', (name) => {
  expect(oxygenBankNameUpdate('Ada', 'Okoro', name)).toBeNull();
});
