import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fullFixture } from '@/lib/brilstash/full/fixture';
import { stageFullCatalogue } from '@/lib/brilstash/full/stage';
import { verifyFullFeed } from '@/lib/brilstash/full/verify';
import { GET } from './route';
import { feedFixture } from './route.test-fixture';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => ({ rpc }) }));
vi.mock('@/lib/brilstash/feed-rate-limit', () => ({
  checkBrilStashFeedRateLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn() } }));
const digest = 'e'.repeat(64);
const { request, host, result } = feedFixture;
const page = {
  ...result,
  totalCount: 101,
  totalPages: 2,
  payloadDigest: digest,
};
beforeEach(() => {
  vi.stubEnv('BRILSTASH_FEED_HOST', host);
  vi.stubEnv('BRILSTASH_FEED_ENV', 'live');
  vi.stubEnv('BRILSTASH_FEED_INGRESS_KEY', 'a'.repeat(64));
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.stubEnv('BRILSTASH_SUPABASE_PROJECT_REF', 'feedtest');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://feedtest.supabase.co');
  vi.stubEnv('BRILSTASH_FULL_DIGEST', digest);
  rpc.mockReset().mockReturnValue({
    setHeader: () => ({
      abortSignal: async () => ({ data: page, error: null }),
    }),
  });
});
afterEach(() => vi.unstubAllEnvs());
function second() {
  const req = request('?page=2&limit=100&min_price=250000');
  req.headers.set('X-Catalogue-Digest', digest);
  return req;
}
it('keeps expansion off by default even with a client-supplied digest', async () => {
  vi.stubEnv('BRILSTASH_FULL_DIGEST', undefined);
  expect((await GET(second())).status).toBe(400);
  const retry = request('?page=1&limit=100&min_price=250000');
  retry.headers.set('X-Catalogue-Digest', digest);
  expect((await GET(retry)).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});
it('serves the pinned final page on the original endpoint with the exact category', async () => {
  const res = await GET(second());
  expect(res.status).toBe(200);
  expect(res.headers.get('x-catalogue-digest')).toBe(digest);
  expect(res.headers.get('x-total-pages')).toBe('2');
  expect(res.headers.get('x-total-count')).toBe('101');
  expect(await res.json()).toEqual(feedFixture.expectedResponse);
  expect(rpc).toHaveBeenCalledWith(
    'read_brilstash_full_page',
    expect.objectContaining({
      p_page: 2,
      p_digest: `${digest}:${digest}`,
      p_limit: 100,
      p_min_price: 250000,
    })
  );
});
it('supports documented bearer-only continuation and rejects mismatched optional pins', async () => {
  const first = request('?page=1&limit=100&min_price=250000');
  rpc.mockReturnValueOnce({
    setHeader: () => ({
      abortSignal: async () => ({
        data: {
          ...page,
          products: Array.from({ length: 100 }, (_, i) => ({
            ...result.products[0],
            external_id: String(i),
          })),
        },
        error: null,
      }),
    }),
  });
  expect((await GET(first)).status).toBe(200);
  expect(
    (await GET(request('?page=2&limit=100&min_price=250000'))).status
  ).toBe(200);
  for (const header of ['', 'f'.repeat(64)]) {
    const req = second();
    req.headers.delete('x-catalogue-digest');
    req.headers.set('x-catalogue-digest', header);
    expect((await GET(req)).status).toBe(400);
  }
  expect(rpc).toHaveBeenCalledTimes(3);
});
it('fails closed on malformed configuration, stale releases and wrong prices', async () => {
  expect((await GET(request('?page=1&limit=100&min_price=0'))).status).toBe(
    400
  );
  rpc.mockReturnValueOnce({
    setHeader: () => ({
      abortSignal: async () => ({
        data: { ...page, payloadDigest: '0'.repeat(64) },
        error: null,
      }),
    }),
  });
  expect((await GET(second())).status).toBe(503);
  vi.stubEnv('BRILSTASH_FULL_DIGEST', 'yes');
  expect((await GET(second())).status).toBe(503);
});

it('round trips every listing through the production route with only documented request headers', async () => {
  const stage = stageFullCatalogue(fullFixture(196));
  vi.stubEnv('BRILSTASH_FULL_DIGEST', stage.digest);
  rpc.mockImplementation((_name, { p_page: n }) => ({
    setHeader: () => ({
      abortSignal: async () => ({
        data: {
          ...page,
          payloadDigest: stage.digest,
          totalCount: 203,
          totalPages: 3,
          products: stage.products.slice((n - 1) * 100, n * 100),
        },
        error: null,
      }),
    }),
  }));
  expect(
    await verifyFullFeed(stage, feedFixture.bearer, (req) => {
      expect([...req.headers.keys()]).toEqual(['authorization']);
      const next = request(new URL(req.url).search, null);
      for (const [name, value] of req.headers) next.headers.set(name, value);
      return GET(next);
    })
  ).toEqual({ products: 203, pages: 3 });
});

it('serves a successor only under its authorized root and returns the actual digest', async () => {
  const next = 'b'.repeat(64);
  const reply = (root: string) =>
    rpc.mockReturnValueOnce({
      setHeader: () => ({
        abortSignal: async () => ({
          data: { root, snapshot: { ...page, payloadDigest: next } },
          error: null,
        }),
      }),
    });
  reply(digest);
  const res = await GET(request('?page=2&limit=100&min_price=250000'));
  expect(res.status).toBe(200);
  expect(res.headers.get('X-Catalogue-Digest')).toBe(next);
  reply(digest);
  expect((await GET(second())).status).toBe(400);
  reply(next);
  expect(
    (await GET(request('?page=2&limit=100&min_price=250000'))).status
  ).toBe(503);
});
