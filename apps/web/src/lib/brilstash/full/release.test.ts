import { expect, it } from 'vitest';
import { fullFixture } from './fixture';
import { prepareRelease } from './release';
import { stageFullCatalogue } from './stage';

it('binds the exact verified file and partner evidence to the release', async () => {
  const stage = stageFullCatalogue(fullFixture(94));
  const file = JSON.stringify(stage);
  const receipt = await prepareRelease(file, stage.digest, 'mail-123');
  expect(receipt).toMatchObject({ pages: 2, products: 101 });
  expect(receipt.sql).toContain(Buffer.from(file).toString('base64'));
  await expect(
    prepareRelease(file, 'a'.repeat(64), 'mail-123')
  ).rejects.toThrow();
  await expect(prepareRelease(file, stage.digest, "x';--")).rejects.toThrow();
  const input = fullFixture(2);
  const first = input.rows[0];
  if (!first) throw Error();
  first.images = [];
  const partial = stageFullCatalogue(input);
  await expect(
    prepareRelease(JSON.stringify(partial), partial.digest, 'mail-123')
  ).rejects.toThrow();
});
