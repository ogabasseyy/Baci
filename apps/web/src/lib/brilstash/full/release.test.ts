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

it('rehearses an eligible addition, price change, withdrawal and floor crossing together', async () => {
  const before = stageFullCatalogue(fullFixture(95));
  const input = fullFixture(96);
  const [repriced, discounted] = input.rows;
  if (!repriced || !discounted) throw Error();
  repriced.price = 310000;
  discounted.price = 249999;
  input.rows.splice(2, 1);
  input.count = input.rows.length;
  const next = stageFullCatalogue(input);
  const ids = new Set(next.products.map((p) => p.external_id));
  expect(before.products.filter((p) => !ids.has(p.external_id))).toHaveLength(
    2
  );
  expect(next.products.filter((p) => p.price_naira === 310000)).toHaveLength(1);
  expect(next.belowFloor).toBe(1);
  expect(
    await prepareRelease(JSON.stringify(next), next.digest, 'feed')
  ).toMatchObject({ pages: 2, products: 101 });
});

it('retains sold-out tracked rows for automatic updates only', async () => {
  const source = fullFixture(2);
  const first = source.rows[0];
  if (!first) throw Error();
  first.onDemand = false;
  first.inventory = 0;
  const next = stageFullCatalogue(source);
  const file = JSON.stringify(next);
  expect(next.products.some((p) => p.stock_quantity === 0)).toBe(true);
  await expect(prepareRelease(file, next.digest, 'feed')).rejects.toThrow();
  expect(
    await prepareRelease(file, next.digest, 'feed', 'automatic')
  ).toMatchObject({ products: 9 });
});
