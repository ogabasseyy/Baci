import { afterEach, expect, it, vi } from 'vitest';
import { BRILSTASH_FEED_PATH } from '../../../config/brilstash-feed';
import { fullFeedMaxAgeMs } from '../../../config/brilstash-full';
import { fullFixture } from './fixture';
import { createFullFeed } from './serve';
import { stageFullCatalogue } from './stage';

afterEach(() => vi.useRealTimers());
it('authenticates each retry, checks the digest and closes an already open reader at expiry', () => {
  const stage = stageFullCatalogue(fullFixture(94));
  const token = 's'.repeat(43);
  const serve = createFullFeed(stage, token);
  const read = (digest: string, key = token) =>
    serve(
      new Request(
        `http://127.0.0.1${BRILSTASH_FEED_PATH}?page=2&limit=100&min_price=250000`,
        {
          headers: {
            authorization: `Bearer ${key}`,
            'X-Catalogue-Digest': digest,
          },
        }
      )
    );
  expect(read(stage.digest, 'x'.repeat(43)).status).toBe(401);
  expect(read('f'.repeat(64)).status).toBe(400);
  expect(read(stage.digest).status).toBe(200);
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(stage.sourceTime) + fullFeedMaxAgeMs);
  expect(read(stage.digest).status).toBe(503);
});
