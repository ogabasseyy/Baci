import { expect, it, vi } from 'vitest';
import { fullFixture } from './fixture';
import { createFullFeed } from './serve';
import { stageFullCatalogue } from './stage';
import { verifyReleasedFeed } from './verify-released-feed';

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
