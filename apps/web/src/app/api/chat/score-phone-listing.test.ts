import { expect, it } from 'vitest';
import { parsePhoneOptions } from './ogabassey-phone-options';
import { scorePhoneListing } from './score-phone-listing';

it('ranks explicit catalog matches and permits generic listings for a live variant check', () => {
  const option = parsePhoneOptions('256GB in Onyx Black');
  expect(
    scorePhoneListing({ name: 'Samsung Galaxy S24 256GB Onyx Black' }, option)
  ).toBe(2);
  expect(scorePhoneListing({ name: 'Samsung Galaxy S24' }, option)).toBe(0);
  expect(
    scorePhoneListing({ name: 'Samsung Galaxy S24 128GB Onyx Black' }, option)
  ).toBeNull();
});
