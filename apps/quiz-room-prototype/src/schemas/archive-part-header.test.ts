import { expect, it } from 'vitest';
import { archivePartHeaderSchema } from './archive-part-header';

it.each([
  null,
  'a'.repeat(64),
])('accepts a valid prior link (%s)', (previous) => {
  expect(archivePartHeaderSchema.parse({ previous })).toEqual({ previous });
});

it.each([
  undefined,
  ['a'.repeat(64)],
  'a'.repeat(63),
  'X'.repeat(64),
])('rejects an invalid prior link (%j)', (previous) => {
  expect(archivePartHeaderSchema.safeParse({ previous }).success).toBe(false);
});
