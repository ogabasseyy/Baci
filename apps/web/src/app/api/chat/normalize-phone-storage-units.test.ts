import { expect, it } from 'vitest';
import { normalizePhoneStorageUnits } from './normalize-phone-storage-units';

it.each([
  ['two hundred and fifty-six gigabytes', '256 GB'],
  ['one thousand and twenty-four GB', '1024 GB'],
  ['a terabyte', '1 TB'],
  ['256GB', '256GB'],
])('normalizes spoken storage %s', (spoken, expected) => {
  expect(normalizePhoneStorageUnits(spoken)).toBe(expected);
});
