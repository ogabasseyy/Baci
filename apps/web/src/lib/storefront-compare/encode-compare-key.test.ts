import { expect, it } from 'vitest';
import { encodeCompareKey } from './encode-compare-key';

it.each([
  ['phone', 'phone'],
  ['a-vs-b', '~612d76732d62'],
  ['~é', '~7ec3a9'],
])('encodes only reserved compare keys %s', (key, expected) => {
  expect(encodeCompareKey(key)).toBe(expected);
});
