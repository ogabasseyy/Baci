import { expect, it, vi } from 'vitest';
import { fullFixture } from './fixture';
import { prepareRelease, verifyReleasedFeed } from './release';
import { createFullFeed } from './serve';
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

it('checks every live page only on the canonical host and rejects stale approval before fetching', async () => {
  const stage = stageFullCatalogue(fullFixture(94));
  const token = 'x'.repeat(43);
  const reader = createFullFeed(stage, token);
  const read = vi.fn(async (req: Request) => {
    expect(new URL(req.url).origin).toBe('https://ogabassey.com');
    expect(req.redirect).toBe('error');
    return reader(req);
  });
  await expect(
    verifyReleasedFeed(stage, 'a'.repeat(64), token, read)
  ).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
  expect(await verifyReleasedFeed(stage, stage.digest, token, read)).toEqual({
    products: 101,
    pages: 2,
  });
  expect(read).toHaveBeenCalledTimes(2);
});
