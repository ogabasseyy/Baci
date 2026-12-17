import { expect, it } from 'vitest';
import { fullFixture } from '../lib/brilstash/full/fixture';
import { fullSourceSchema } from './brilstash-full';

it('checks the reviewed scope, pilot, source count and exact selection shape', () => {
  const input = fullFixture(1);
  const row = input.rows[0];
  expect(fullSourceSchema.safeParse(input).success).toBe(true);
  expect(fullSourceSchema.safeParse(fullFixture(0)).success).toBe(true);
  for (const edit of [
    { merchantId: input.installationId },
    { installationId: 'invalid' },
    { sourceTime: 'today' },
    { pilotDigest: 'a'.repeat(63) },
    { pilot: input.pilot.slice(1) },
    { pilot: [...input.pilot, ...input.pilot] },
    { count: 0 },
    { unexpected: 1 },
  ]) {
    expect(fullSourceSchema.safeParse({ ...input, ...edit }).success).toBe(
      false
    );
  }
  for (const edit of [
    { id: 'bad' },
    { parent: 'bad' },
    { kind: 'anchor' },
    { images: Array(11).fill('x') },
    { inventory: 1.5 },
    { onDemand: 1 },
    { attributes: { color: [] } },
    { selectable: 'true' },
    { extra: 'private' },
    { fallback: ['http://untrusted.example/a.jpg'] },
  ]) {
    expect(
      fullSourceSchema.safeParse({ ...input, rows: [{ ...row, ...edit }] })
        .success
    ).toBe(false);
  }
  expect(
    fullSourceSchema.safeParse({
      ...input,
      rows: [
        {
          ...row,
          fallback: ['https://cdn.ogabassey.com/core-assets/products/a.jpg'],
        },
      ],
    }).success
  ).toBe(true);
});
