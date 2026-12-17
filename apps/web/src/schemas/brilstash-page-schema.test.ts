import { expect, it } from 'vitest';
import { pageSchema } from './brilstash-page-schema';

const id = '30000000-0000-4000-8000-000000000001';
const base = {
  status: 'ok',
  products: [],
  generationId: id,
  credentialId: id,
  payloadDigest: 'a'.repeat(64),
};
it.each([
  [false, 0, 0, true],
  [false, 7, 7, true],
  [false, 8, 1, false],
  [false, 7, 8, false],
  [true, 7, 1, false],
  [true, 8, 1, true],
  [true, 3776, 38, true],
  [true, 8, 0, false],
] as const)('checks mode %s count %i pages %i', (expanded, totalCount, totalPages, valid) => {
  const schema = pageSchema(expanded);
  const input = { ...base, totalCount, totalPages };
  expect(schema.safeParse(input).success).toBe(valid);
  expect(schema.safeParse({ ...input, extra: true }).success).toBe(false);
  expect(schema.safeParse({ status: 'unavailable', extra: true }).success).toBe(
    false
  );
});
