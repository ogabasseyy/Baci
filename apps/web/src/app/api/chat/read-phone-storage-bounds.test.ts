import { expect, it } from 'vitest';
import { readPhoneStorageBounds } from './read-phone-storage-bounds';

it('identifies each bound without dropping a separate exact preference', () => {
  const text = 'Between 128GB and 512GB, but I prefer 256GB';
  expect([...readPhoneStorageBounds(text)]).toEqual([
    text.indexOf('128GB'),
    text.indexOf('512GB'),
  ]);
});

it.each([
  'iPhone 15-256GB',
  '128GB + 256GB',
  '256GB or 512GB',
  'up to ₦256,000',
])('keeps ordinary options and non-storage quantities out of the bounds: %s', (text) => {
  expect(readPhoneStorageBounds(text).size).toBe(0);
});
