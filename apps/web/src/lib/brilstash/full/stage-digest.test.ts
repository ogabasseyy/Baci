import { expect, it } from 'vitest';
import { fullFixture } from './fixture';
import { stageFullCatalogue } from './stage';
import { stageDigest } from './stage-digest';

it('binds identity values independently of insertion order', () => {
  const stage = stageFullCatalogue(fullFixture(2));
  const identities = Object.fromEntries(
    Object.entries(stage.identities).reverse()
  );
  expect(stageDigest({ ...stage, identities })).toBe(stage.digest);
  expect(stageDigest({ ...stage, identities: {} })).not.toBe(stage.digest);
});
