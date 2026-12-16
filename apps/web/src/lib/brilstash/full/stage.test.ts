import { expect, it } from 'vitest';
import { fullFixture } from './fixture';
import { stageFullCatalogue } from './stage';

it('preserves all original selections and distinguishes below-floor from rejected rows', () => {
  const input = fullFixture(3);
  const [low, missing] = input.rows;
  if (!low || !missing) throw Error();
  low.price = 249999;
  missing.images = [];
  const stage = stageFullCatalogue(input);
  expect(stage.products).toHaveLength(8);
  expect(stage.products).toEqual(expect.arrayContaining(input.pilot));
  expect(stage.belowFloor).toBe(1);
  expect(stage.rejected).toEqual([
    { sourceRef: `variant:${missing.id}`, code: 'missing_images' },
  ]);
  expect(() =>
    stageFullCatalogue({ ...input, rows: [low, missing, low] })
  ).toThrow(/Duplicate source/);
});
it('rejects an unapproved pilot and a removed selection on refresh', () => {
  const input = fullFixture(1);
  const stage = stageFullCatalogue(input);
  expect(() =>
    stageFullCatalogue({ ...input, pilotDigest: '0'.repeat(64) })
  ).toThrow(/Pilot mismatch/);
  expect(() =>
    stageFullCatalogue({ ...input, rows: [], count: 0 }, stage)
  ).toThrow(/removal/);
});
