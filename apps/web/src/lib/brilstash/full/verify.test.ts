import { expect, it, vi } from 'vitest';
import { fullFixture } from './fixture';
import { createFullFeed } from './serve';
import { stageFullCatalogue } from './stage';
import { verifyFullFeed } from './verify';

it('checks every page and rejects a reordered final page even with matching totals and digest', async () => {
  const stage = stageFullCatalogue(fullFixture(195));
  const token = 'v'.repeat(43);
  const serve = createFullFeed(stage, token);
  const read = vi.fn(async (req: Request) => {
    const response = serve(req);
    if (new URL(req.url).searchParams.get('page') !== '3') return response;
    expect(req.headers.has('X-Catalogue-Digest')).toBe(false);
    return Response.json((await response.json()).reverse(), {
      headers: response.headers,
    });
  });
  await expect(verifyFullFeed(stage, token, read)).rejects.toThrow(/page 3/);
  expect(read).toHaveBeenCalledTimes(3);
  await expect(
    verifyFullFeed(stage, token, read, 'https://example.org')
  ).rejects.toThrow(/loopback/);
  expect(read).toHaveBeenCalledTimes(3);
});
