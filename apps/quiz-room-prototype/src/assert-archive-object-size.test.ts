import { expect, it } from 'vitest';
import { assertArchiveObjectSize } from './assert-archive-object-size';

it('allows whole byte counts through the 2 MiB limit', () => {
  expect(() => assertArchiveObjectSize(0)).not.toThrow();
  expect(() => assertArchiveObjectSize(2 * 1024 * 1024)).not.toThrow();
});

it.each([
  -1,
  0.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  2 * 1024 * 1024 + 1,
])('rejects invalid or oversized byte count %s', (bytes) => {
  expect(() => assertArchiveObjectSize(bytes)).toThrow('exceeds size limit');
});
