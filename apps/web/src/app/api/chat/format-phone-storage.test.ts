import { expect, it } from 'vitest';
import { formatPhoneStorage } from './format-phone-storage';

it.each([
  [128, '128 GB'],
  [1024, '1 TB'],
  [1536, '1536 GB'],
  [2048, '2 TB'],
])('formats %s GB as %s', (size, formatted) => {
  expect(formatPhoneStorage(size)).toBe(formatted);
});
