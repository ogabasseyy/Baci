import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSameOriginOgabasseyImageResponse as image } from './ogabassey-same-origin-cdn-image';

// A minimal AVIF file-type box for exercising the streaming cache.
const bytes = new TextEncoder().encode('\0\0\0\x14ftypavif\0\0\0\0avif');
const headers = {
  'cache-control': 'public, max-age=31536000, immutable',
  'content-length': String(bytes.length),
  'content-type': 'image/avif',
};
function request(name: string) {
  return {
    assetPath: `core-assets/products/${name}.avif`,
    options: {
      fit: 'inside' as const,
      format: 'avif' as const,
      quality: 35,
      width: 640,
    },
  };
}
const fresh = () => new Response(bytes, { headers });

afterEach(() => {
  vi.useRealTimers();
});

describe('repeat requests for immutable product images', () => {
  it('streams the first response and reuses only completed bytes with the same safe headers', async () => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const fetcher = vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              source = controller;
            },
          }),
          { headers }
        )
    );
    const first = await image(request('stream'), fetcher);
    if (!first.body) throw new Error('Missing streamed product image');
    const reader = first.body.getReader();
    source.enqueue(bytes.slice(0, 12));
    expect((await reader.read()).value).toEqual(bytes.slice(0, 12));
    source.enqueue(bytes.slice(12));
    source.close();
    expect((await reader.read()).value).toEqual(bytes.slice(12));
    expect((await reader.read()).done).toBe(true);
    for (let i = 0; i < 2; i++) {
      const hit = await image(request('stream'), fetcher);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect([...hit.headers]).toEqual([...first.headers]);
      expect(hit.headers.get('content-security-policy')).toContain('sandbox');
      expect(new Uint8Array(await hit.arrayBuffer())).toEqual(bytes);
    }
  });

  it('passes cancellation upstream without publishing a partial entry', async () => {
    const cancel = vi.fn();
    const fetcher = vi
      .fn(async () => fresh())
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes);
            },
            cancel,
          }),
          { headers }
        )
      );
    const first = await image(request('cancelled'), fetcher);
    const reader = first.body?.getReader();
    expect((await reader?.read())?.value).toEqual(bytes);
    await reader?.cancel();
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    await (await image(request('cancelled'), fetcher)).arrayBuffer();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('keys every rendition and version separately and expires old entries', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fetcher = vi.fn(async () => fresh());
    const base = request('versioned');
    for (const [path, query] of [
      [base, 'v=one'],
      [base, 'v=one'],
      [base, 'v=two'],
      [request('different'), 'v=one'],
      [{ ...base, options: { ...base.options, width: 828 } }, 'v=one'],
      [{ ...base, options: { ...base.options, quality: 40 } }, 'v=one'],
    ] as const) {
      await (
        await image(path, fetcher, new URLSearchParams(query))
      ).arrayBuffer();
    }
    expect(fetcher).toHaveBeenCalledTimes(5);
    vi.setSystemTime(Date.now() + 301_000);
    await (
      await image(base, fetcher, new URLSearchParams('v=one'))
    ).arrayBuffer();
    expect(fetcher).toHaveBeenCalledTimes(6);
  });

  it.each([
    ['private', { 'cache-control': 'private, no-store' }],
    ['revalidate', { 'cache-control': 'public, max-age=0, immutable' }],
    ['expired', { age: '31536000' }],
    ['encoded', { 'content-encoding': 'gzip' }],
    ['partial', { 'content-range': 'bytes 0-19/50' }],
    ['varies', { vary: 'Accept' }],
    ['cookie', { 'set-cookie': 'unused=1' }],
    ['wrong-type', { 'content-type': 'text/html' }],
    ['short', { 'content-length': '24' }],
    ['long', { 'content-length': '12' }],
    ['oversize', { 'content-length': '32769' }],
  ] as const)('does not remember %s responses', async (name, overrides) => {
    const fetcher = vi.fn(
      async () =>
        new Response(
          name === 'oversize'
            ? new Uint8Array([
                ...bytes,
                ...new Uint8Array(32769 - bytes.length),
              ])
            : bytes,
          {
            headers: { ...headers, ...overrides },
          }
        )
    );
    for (let i = 0; i < 2; i++)
      await (await image(request(name), fetcher)).arrayBuffer();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('retries errors, mislabeled bodies and interrupted downloads', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
      .mockResolvedValueOnce(
        new Response(new Uint8Array(bytes.length), { headers })
      )
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(c) {
              c.error(new Error('interrupted'));
            },
          }),
          { headers }
        )
      )
      .mockImplementation(async () => fresh());
    expect((await image(request('retry'), fetcher)).status).toBe(502);
    await (await image(request('retry'), fetcher)).arrayBuffer();
    await expect(
      (await image(request('retry'), fetcher)).arrayBuffer()
    ).rejects.toThrow('interrupted');
    for (let i = 0; i < 2; i++)
      expect(
        new Uint8Array(
          await (await image(request('retry'), fetcher)).arrayBuffer()
        )
      ).toEqual(bytes);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('evicts the oldest entry at the size limit and leaves blog images alone', async () => {
    const fetcher = vi.fn(async () => fresh());
    for (let i = 0; i <= 128; i++)
      await (await image(request(`evict-${i}`), fetcher)).arrayBuffer();
    await (await image(request('evict-128'), fetcher)).arrayBuffer();
    await (await image(request('evict-0'), fetcher)).arrayBuffer();
    const blog = {
      ...request('blog'),
      assetPath: 'core-assets/blog/cover.avif',
    };
    for (let i = 0; i < 2; i++)
      await (await image(blog, fetcher)).arrayBuffer();
    expect(fetcher).toHaveBeenCalledTimes(132);
  });
});
