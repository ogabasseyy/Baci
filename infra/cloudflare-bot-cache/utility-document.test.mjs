import assert from 'node:assert/strict';
import test from 'node:test';
import { createBotCacheHandler } from './worker.mjs';

const shared = 's-maxage=300, stale-while-revalidate=3300';
const browser = 'public, max-age=0, must-revalidate';
const cdn = 'max-age=270, stale-while-revalidate=30';

async function probe({
  path = '/swap',
  host = 'ogabassey.com',
  headers = {},
  method = 'GET',
  origin = {},
  status = 200,
} = {}) {
  const request = new Request(`https://${host}${path}`, {
    method,
    headers: { 'sec-fetch-dest': 'document', accept: 'text/html', ...headers },
  });
  const upstream = new Response(
    method === 'HEAD' ? null : '<html>utility</html>',
    {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': shared,
        'cdn-cache-control': cdn,
        'x-vercel-cache': 'HIT',
        etag: '"v1"',
        ...origin,
      },
    }
  );
  let calls = 0;
  const handle = createBotCacheHandler({
    fetchImpl: (req) => {
      calls++;
      assert.equal(req, request);
      return Promise.resolve(upstream);
    },
  });
  const response = await handle(request);
  assert.equal(calls, 1);
  return { response, upstream };
}

for (const path of ['/swap', '/repairs']) {
  test(
    path +
      ' restores browser revalidation on warm HTML without changing upstream caching',
    async () => {
      const { response, upstream } = await probe({ path });
      assert.equal(response.headers.get('cache-control'), browser);
      assert.equal(response.headers.get('cdn-cache-control'), cdn);
      assert.equal(response.headers.get('etag'), '"v1"');
      assert.equal(response.body, upstream.body);
      assert.equal(await response.text(), '<html>utility</html>');
    }
  );
}

test('leaves other routes, sessions, previews, router requests and unexpected responses intact', async () => {
  for (const input of [
    { host: 'www.ogabassey.com' },
    { path: '/swap?model=1' },
    { path: '/swap/device' },
    { path: '/imei-check' },
    { method: 'POST' },
    ...[
      'Authorization',
      'X-Supabase-Auth-Token',
      'RSC',
      'Next-Url',
      'Next-Router-Prefetch',
      'Next-Router-State-Tree',
      'Next-Router-Segment-Prefetch',
    ].map((key) => ({ headers: { [key]: '1' } })),
    ...[
      'sb-project-auth-token.0=synthetic',
      '__next_preview_data=x',
      '__prerender_bypass=x',
    ].map((cookie) => ({ headers: { cookie } })),
    { headers: { 'sec-fetch-dest': 'empty' } },
    { headers: { accept: 'text/x-component' } },
    { headers: { accept: 'text/markdown' } },
    { headers: { 'user-agent': 'Googlebot' } },
    { status: 302 },
    { status: 500 },
    { origin: { 'set-cookie': 'test=x' } },
    { origin: { 'cdn-cache-control': 'private, no-store' } },
    { origin: { 'cache-control': 'private, no-store' } },
    { origin: { 'cache-control': browser } },
    { origin: { 'content-type': 'application/json' } },
  ]) {
    const { response, upstream } = await probe(input);
    assert.equal(response, upstream, JSON.stringify(input));
  }
});
