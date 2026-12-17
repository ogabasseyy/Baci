import { expect, it } from 'vitest';
import { expected } from './jumia-history-observation.test-fixtures';
import {
  createJumiaHistoryReadFence,
  readJumiaHistoryPage,
} from './jumia-history-observation-read';

it('charges both failed and successful GET bytes within the same read budget', async () => {
  const signal = new AbortController().signal;
  const request = {
    scope: expected,
    query: {
      shopId: expected.shopId,
      sellerSku: expected.sellerSku,
      cursor: null,
    },
    signal,
    deadline: Date.now() + 1_000,
    maxDecodedBytes: 5,
  };

  const observed = await readJumiaHistoryPage(
    async ({ admitGet }) => {
      expect(admitGet()?.consumeDecodedBytes(2)).toBe(true);
      expect(admitGet()?.consumeDecodedBytes(3)).toBe(true);
      return { kind: 'page', bytes: Uint8Array.of(0, 1, 2) };
    },
    request,
    () => true,
    () => true
  );

  expect(observed?.consumedDecodedBytes).toBe(5);
});

it('closes the read fence before a late transport can consume bytes', () => {
  const now = Date.now();
  const fence = createJumiaHistoryReadFence(
    new AbortController().signal,
    now + 1_000,
    now
  );

  expect(fence.open()).toBe(true);
  fence.close();
  expect(fence.signal.aborted).toBe(true);
  expect(fence.open()).toBe(false);
});
