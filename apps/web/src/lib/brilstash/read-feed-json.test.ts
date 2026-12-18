import { expect, it, vi } from 'vitest';
import { BRILSTASH_JSON_MAX_BYTES } from '../../config/brilstash-feed';
import { readFeedJson } from './read-feed-json';

it('accepts exactly the byte budget, including a split UTF-8 character', async () => {
  const bytes = new TextEncoder().encode(
    '"₦"'.padEnd(BRILSTASH_JSON_MAX_BYTES - 2)
  );
  const response = new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(bytes.slice(0, 2));
        c.enqueue(bytes.slice(2));
        c.close();
      },
    })
  );
  expect(await readFeedJson(response)).toBe('₦');
  expect(response.body?.locked).toBe(false);
});
it('cancels excessive input and rejects missing, malformed and non-UTF8 JSON', async () => {
  const cancel = vi.fn();
  const response = new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(BRILSTASH_JSON_MAX_BYTES + 1));
      },
      cancel,
    })
  );
  await expect(readFeedJson(response)).rejects.toThrow();
  expect(cancel).toHaveBeenCalledOnce();
  for (const invalid of [
    new Response(null),
    new Response('['),
    new Response(new Uint8Array([34, 255, 34])),
  ]) {
    await expect(readFeedJson(invalid)).rejects.toThrow();
  }
});
