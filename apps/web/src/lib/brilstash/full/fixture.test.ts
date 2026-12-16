import { expect, it } from 'vitest';
import { fullSourceSchema } from '../../../schemas/brilstash-full';
import { digestBrilStashPayload } from '../catalogue-snapshot';
import { fullFixture } from './fixture';

it.each([
  0, 93, 94,
])('creates an intact seven-item pilot plus %i independent variants', (count) => {
  const input = fullFixture(count);
  expect(fullSourceSchema.parse(input)).toEqual(input);
  expect(input.pilot).toHaveLength(7);
  expect(input.pilotDigest).toBe(digestBrilStashPayload(input.pilot));
  expect(input.rows).toHaveLength(count);
  expect(new Set(input.rows.map((row) => row.id)).size).toBe(count);
  expect(
    input.rows.every(
      (row) => row.kind === 'variant' && row.price === 250000 && row.onDemand
    )
  ).toBe(true);
});
